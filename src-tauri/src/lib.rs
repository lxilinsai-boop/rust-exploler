use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, UNIX_EPOCH};
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
#[cfg(windows)]
use std::os::windows::fs::MetadataExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: u64,
    pub extension: String,
    pub is_hidden: bool,
}

#[derive(Serialize)]
pub struct DirListing {
    pub path: String,
    pub entries: Vec<FileEntry>,
    pub elapsed_us: u128,
}

#[derive(Serialize)]
pub struct DriveInfo {
    pub name: String,
    pub path: String,
    pub label: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Serialize)]
pub struct QuickPath {
    pub name: String,
    pub path: String,
    pub icon: String,
}

#[derive(Serialize)]
pub struct PreviewData {
    pub kind: String, // "image" | "text" | "none"
    pub content: String,
}

#[tauri::command]
fn get_initial_path() -> String {
    if let Some(arg) = std::env::args().nth(1) {
        let trimmed = arg.trim().trim_matches('"');
        if !trimmed.is_empty() && !trimmed.starts_with("::") {
            let p = Path::new(trimmed);
            if p.is_dir() {
                return trimmed.to_string();
            }
            if let Some(parent) = p.parent() {
                if parent.is_dir() {
                    return parent.to_string_lossy().to_string();
                }
            }
        }
    }
    "THIS_PC".to_string()
}

#[tauri::command]
fn get_quick_paths() -> Vec<QuickPath> {
    let mut items = Vec::new();
    let profile = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\User".to_string());
    let base = PathBuf::from(&profile);

    let candidates = [
        ("Desktop", base.join("OneDrive").join("Desktop"), base.join("Desktop"), "monitor"),
        ("Downloads", base.join("Downloads"), base.join("Downloads"), "download"),
        ("Documents", base.join("OneDrive").join("Documents"), base.join("Documents"), "file-text"),
        ("Pictures", base.join("OneDrive").join("Gambar"), base.join("Pictures"), "image"),
        ("Videos", base.join("Videos"), base.join("Videos"), "video"),
    ];

    for (label, primary, fallback, icon) in candidates {
        let chosen = if primary.exists() { primary } else { fallback };
        if chosen.exists() {
            items.push(QuickPath {
                name: label.to_string(),
                path: chosen.to_string_lossy().to_string(),
                icon: icon.to_string(),
            });
        }
    }

    let backup_c = PathBuf::from("D:\\Backup_C");
    if backup_c.exists() {
        items.push(QuickPath {
            name: "Backup_C (D:)".to_string(),
            path: backup_c.to_string_lossy().to_string(),
            icon: "folder-heart".to_string(),
        });
    }

    items
}

#[tauri::command]
fn list_drives() -> Vec<DriveInfo> {
    let mut drives = Vec::new();
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Storage::FileSystem::{
            GetDiskFreeSpaceExW, GetLogicalDrives, GetVolumeInformationW,
        };

        let mask = GetLogicalDrives();
        for i in 0..26u8 {
            if (mask & (1 << i)) != 0 {
                let letter = (b'A' + i) as char;
                let root = format!("{}:\\", letter);
                let wide: Vec<u16> = std::ffi::OsStr::new(&root)
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();

                let mut free_avail: u64 = 0;
                let mut total_bytes: u64 = 0;
                let mut total_free: u64 = 0;
                let ok = GetDiskFreeSpaceExW(
                    wide.as_ptr(),
                    &mut free_avail,
                    &mut total_bytes,
                    &mut total_free,
                );
                if ok != 0 {
                    let mut vol_name = [0u16; 261];
                    let vol_ok = GetVolumeInformationW(
                        wide.as_ptr(),
                        vol_name.as_mut_ptr(),
                        vol_name.len() as u32,
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        0,
                    );
                    let label = if vol_ok != 0 {
                        let len = vol_name.iter().position(|&c| c == 0).unwrap_or(0);
                        String::from_utf16_lossy(&vol_name[..len])
                    } else {
                        String::new()
                    };

                    drives.push(DriveInfo {
                        name: format!("Local Disk ({}:)", letter),
                        path: root,
                        label: if label.is_empty() {
                            format!("Drive {}:", letter)
                        } else {
                            label
                        },
                        total_bytes,
                        free_bytes: free_avail,
                    });
                }
            }
        }
    }
    drives
}

fn entry_from_path(path: &Path, meta: &fs::Metadata) -> FileEntry {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let is_dir = meta.is_dir();
    let size = if is_dir { 0 } else { meta.len() };
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let extension = if is_dir {
        String::new()
    } else {
        path.extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default()
    };

    #[cfg(windows)]
    let is_hidden = (meta.file_attributes() & 0x2) != 0;
    #[cfg(not(windows))]
    let is_hidden = name.starts_with('.');

    FileEntry {
        name,
        path: path.to_string_lossy().to_string(),
        is_dir,
        size,
        modified,
        extension,
        is_hidden,
    }
}

#[tauri::command]
fn read_directory(path: String, show_hidden: bool) -> Result<DirListing, String> {
    let start = Instant::now();
    let dir_path = Path::new(&path);
    let read_dir = fs::read_dir(dir_path).map_err(|e| format!("Gagal membuka folder: {}", e))?;

    let mut entries = Vec::with_capacity(128);
    for item in read_dir.flatten() {
        let p = item.path();
        if let Ok(meta) = item.metadata() {
            let entry = entry_from_path(&p, &meta);
            if !show_hidden && entry.is_hidden {
                continue;
            }
            entries.push(entry);
        }
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(DirListing {
        path,
        entries,
        elapsed_us: start.elapsed().as_micros(),
    })
}

#[tauri::command]
fn search_directory(root: String, query: String, max_results: Option<usize>) -> Result<DirListing, String> {
    let start = Instant::now();
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return read_directory(root, false);
    }

    let limit = max_results.unwrap_or(250);
    let mut entries = Vec::new();

    for entry in WalkDir::new(&root)
        .max_depth(6)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.depth() == 0 {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if name.to_lowercase().contains(&q) {
            if let Ok(meta) = entry.metadata() {
                entries.push(entry_from_path(entry.path(), &meta));
                if entries.len() >= limit {
                    break;
                }
            }
        }
    }

    Ok(DirListing {
        path: root,
        entries,
        elapsed_us: start.elapsed().as_micros(),
    })
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Gagal membuka file: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("Gagal membuka Explorer: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn create_folder(parent: String, name: String) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Nama folder tidak boleh kosong".to_string());
    }
    let target = Path::new(&parent).join(trimmed);
    fs::create_dir(&target).map_err(|e| format!("Gagal membuat folder: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn rename_item(old_path: String, new_name: String) -> Result<String, String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() {
        return Err("Nama baru tidak boleh kosong".to_string());
    }
    let old = Path::new(&old_path);
    let parent = old.parent().ok_or("Path tidak valid")?;
    let new_path = parent.join(trimmed);
    fs::rename(old, &new_path).map_err(|e| format!("Gagal mengganti nama: {}", e))?;
    Ok(new_path.to_string_lossy().to_string())
}

#[tauri::command]
fn trash_items(paths: Vec<String>) -> Result<(), String> {
    trash::delete_all(&paths).map_err(|e| format!("Gagal memindahkan ke Recycle Bin: {}", e))
}

fn unique_dest(dest_dir: &Path, file_name: &std::ffi::OsStr) -> PathBuf {
    let candidate = dest_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "item".to_string());
    let ext = Path::new(file_name)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();

    for i in 1..1000 {
        let next = dest_dir.join(format!("{} ({}){}", stem, i, ext));
        if !next.exists() {
            return next;
        }
    }
    candidate
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

#[tauri::command]
fn paste_items(sources: Vec<String>, dest_dir: String, mode: String) -> Result<usize, String> {
    let dest = Path::new(&dest_dir);
    let mut count = 0;

    for src_str in sources {
        let src = Path::new(&src_str);
        if !src.exists() {
            continue;
        }
        let file_name = src.file_name().ok_or("Nama file tidak valid")?;
        let target = unique_dest(dest, file_name);

        if mode == "cut" {
            if fs::rename(src, &target).is_err() {
                // Cross-drive move fallback: copy then remove
                if src.is_dir() {
                    copy_dir_recursive(src, &target).map_err(|e| e.to_string())?;
                    fs::remove_dir_all(src).map_err(|e| e.to_string())?;
                } else {
                    fs::copy(src, &target).map_err(|e| e.to_string())?;
                    fs::remove_file(src).map_err(|e| e.to_string())?;
                }
            }
        } else if src.is_dir() {
            copy_dir_recursive(src, &target).map_err(|e| e.to_string())?;
        } else {
            fs::copy(src, &target).map_err(|e| e.to_string())?;
        }
        count += 1;
    }

    Ok(count)
}

#[tauri::command]
fn copy_files_to_clipboard(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Err("Tidak ada file yang dipilih".to_string());
    }
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
        };
        use windows_sys::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
        };

        #[repr(C)]
        struct DropFiles {
            p_files: u32,
            pt_x: i32,
            pt_y: i32,
            f_nc: i32,
            f_wide: i32,
        }

        const CF_HDROP: u32 = 15;

        let mut wide_chars: Vec<u16> = Vec::new();
        for p in &paths {
            wide_chars.extend(std::ffi::OsStr::new(p).encode_wide());
            wide_chars.push(0);
        }
        wide_chars.push(0); // double null terminator

        let header_size = std::mem::size_of::<DropFiles>();
        let total_bytes = header_size + wide_chars.len() * 2;

        let hglobal = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes);
        if hglobal.is_null() {
            return Err("Gagal mengalokasi memori clipboard".to_string());
        }

        let ptr = GlobalLock(hglobal) as *mut u8;
        if ptr.is_null() {
            return Err("Gagal mengunci memori clipboard".to_string());
        }

        let header = DropFiles {
            p_files: header_size as u32,
            pt_x: 0,
            pt_y: 0,
            f_nc: 0,
            f_wide: 1,
        };
        std::ptr::copy_nonoverlapping(
            &header as *const DropFiles as *const u8,
            ptr,
            header_size,
        );
        std::ptr::copy_nonoverlapping(
            wide_chars.as_ptr() as *const u8,
            ptr.add(header_size),
            wide_chars.len() * 2,
        );
        GlobalUnlock(hglobal);

        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("Clipboard sedang dipakai aplikasi lain".to_string());
        }
        EmptyClipboard();
        let res = SetClipboardData(CF_HDROP, hglobal);
        CloseClipboard();

        if res.is_null() {
            return Err("Gagal menulis file ke clipboard Windows".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
fn read_preview(path: String) -> PreviewData {
    let p = Path::new(&path);
    let Ok(meta) = fs::metadata(p) else {
        return PreviewData { kind: "none".into(), content: String::new() };
    };
    if meta.is_dir() {
        return PreviewData { kind: "none".into(), content: String::new() };
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let img_mime = match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        _ => None,
    };

    if let Some(mime) = img_mime {
        if meta.len() <= 5 * 1024 * 1024 {
            if let Ok(bytes) = fs::read(p) {
                return PreviewData {
                    kind: "image".into(),
                    content: format!("data:{};base64,{}", mime, BASE64.encode(bytes)),
                };
            }
        }
    }

    let is_text = matches!(
        ext.as_str(),
        "txt" | "md" | "json" | "js" | "ts" | "tsx" | "jsx" | "rs" | "py" | "html" | "css" | "toml" | "yaml" | "yml" | "csv" | "log" | "xml" | "sql" | "ps1" | "bat" | "ini"
    );

    if is_text && meta.len() <= 512 * 1024 {
        if let Ok(bytes) = fs::read(p) {
            let slice = if bytes.len() > 10_000 { &bytes[..10_000] } else { &bytes };
            return PreviewData {
                kind: "text".into(),
                content: String::from_utf8_lossy(slice).to_string(),
            };
        }
    }

    PreviewData { kind: "none".into(), content: String::new() }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_initial_path,
            get_quick_paths,
            list_drives,
            read_directory,
            search_directory,
            open_path,
            reveal_in_explorer,
            create_folder,
            rename_item,
            trash_items,
            paste_items,
            copy_files_to_clipboard,
            read_preview
        ])
        .run(tauri::generate_context!())
        .expect("error while running SwiftFiles");
}
