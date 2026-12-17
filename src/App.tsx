import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Clipboard,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderHeart,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  List,
  Monitor,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react";

interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified: number;
  extension: string;
  is_hidden: boolean;
}

interface DirListing {
  path: string;
  entries: FileEntry[];
  elapsed_us: number;
}

interface DriveInfo {
  name: string;
  path: string;
  label: string;
  total_bytes: number;
  free_bytes: number;
}

interface QuickPath {
  name: string;
  path: string;
  icon: string;
}

interface PreviewData {
  kind: "image" | "text" | "none";
  content: string;
}

interface TabState {
  id: string;
  path: string; // "THIS_PC" or real path
  history: string[];
  historyIndex: number;
}

type SortKey = "name" | "size" | "modified" | "extension";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(secs: number): string {
  if (!secs) return "-";
  const d = new Date(secs * 1000);
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getTabTitle(path: string): string {
  if (path === "THIS_PC") return "This PC";
  const clean = path.replace(/\\+$/, "");
  const parts = clean.split("\\");
  return parts[parts.length - 1] || path;
}

function renderFileIcon(entry: FileEntry, size = 18) {
  if (entry.is_dir) return <Folder size={size} color="#fbbf24" fill="#fbbf24" fillOpacity={0.22} />;
  const ext = entry.extension;
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(ext))
    return <FileImage size={size} color="#38bdf8" />;
  if (["mp4", "mkv", "mov", "avi", "webm"].includes(ext))
    return <FileVideo size={size} color="#c084fc" />;
  if (["mp3", "wav", "flac", "ogg", "m4a"].includes(ext))
    return <FileAudio size={size} color="#f472b6" />;
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext))
    return <FileArchive size={size} color="#fb923c" />;
  if (["ts", "tsx", "js", "jsx", "rs", "py", "html", "css", "json", "toml", "sql", "c", "cpp", "java"].includes(ext))
    return <FileCode size={size} color="#4ade80" />;
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md"].includes(ext))
    return <FileText size={size} color="#60a5fa" />;
  return <File size={size} color="#94a3b8" />;
}

function renderQuickIcon(name: string) {
  switch (name) {
    case "monitor": return <Monitor size={16} color="#60a5fa" />;
    case "download": return <Download size={16} color="#34d399" />;
    case "file-text": return <FileText size={16} color="#93c5fd" />;
    case "image": return <FileImage size={16} color="#38bdf8" />;
    case "video": return <FileVideo size={16} color="#c084fc" />;
    case "folder-heart": return <FolderHeart size={16} color="#f472b6" />;
    default: return <Folder size={16} color="#fbbf24" />;
  }
}

export default function App() {
  const [tabs, setTabs] = useState<TabState[]>([
    { id: "tab-1", path: "THIS_PC", history: ["THIS_PC"], historyIndex: 0 },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-1");
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [quickPaths, setQuickPaths] = useState<QuickPath[]>([]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [elapsedUs, setElapsedUs] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [showHidden, setShowHidden] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [preview, setPreview] = useState<PreviewData>({ kind: "none", content: "" });

  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDeepSearch, setIsDeepSearch] = useState(false);

  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState("");

  const [clipboard, setClipboard] = useState<{ paths: string[]; mode: "copy" | "cut" } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry?: FileEntry } | null>(null);
  const [modal, setModal] = useState<
    | { type: "newFolder"; value: string }
    | { type: "rename"; entry: FileEntry; value: string }
    | null
  >(null);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const [d, q] = await Promise.all([
        invoke<DriveInfo[]>("list_drives"),
        invoke<QuickPath[]>("get_quick_paths"),
      ]);
      setDrives(d);
      setQuickPaths(q);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loadDirectory = useCallback(
    async (path: string) => {
      setErrorMsg(null);
      setSelectedPaths([]);
      setIsDeepSearch(false);
      if (path === "THIS_PC") {
        setEntries([]);
        setElapsedUs(0);
        await loadMeta();
        return;
      }
      setLoading(true);
      try {
        const res = await invoke<DirListing>("read_directory", {
          path,
          showHidden,
        });
        setEntries(res.entries);
        setElapsedUs(res.elapsed_us);
      } catch (e) {
        setErrorMsg(String(e));
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [showHidden, loadMeta]
  );

  useEffect(() => {
    loadMeta();
    invoke<string>("get_initial_path").then((initial) => {
      if (initial && initial !== "THIS_PC") {
        setTabs([{ id: "tab-1", path: initial, history: [initial], historyIndex: 0 }]);
        setActiveTabId("tab-1");
      }
    }).catch(() => {});
  }, [loadMeta]);

  useEffect(() => {
    if (activeTab) {
      loadDirectory(activeTab.path);
    }
  }, [activeTab?.path, showHidden, loadDirectory]);

  // Preview selected item
  const primarySelected = useMemo(
    () => entries.find((e) => e.path === selectedPaths[0]) || null,
    [entries, selectedPaths]
  );

  useEffect(() => {
    if (!showPreview || !primarySelected || primarySelected.is_dir) {
      setPreview({ kind: "none", content: "" });
      return;
    }
    let cancelled = false;
    invoke<PreviewData>("read_preview", { path: primarySelected.path }).then((res) => {
      if (!cancelled) setPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [primarySelected, showPreview]);

  const navigate = useCallback(
    (newPath: string) => {
      setSearchQuery("");
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== activeTabId) return t;
          if (t.path === newPath) return t;
          const nextHist = t.history.slice(0, t.historyIndex + 1);
          nextHist.push(newPath);
          return {
            ...t,
            path: newPath,
            history: nextHist,
            historyIndex: nextHist.length - 1,
          };
        })
      );
    },
    [activeTabId]
  );

  const goBack = () => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTabId || t.historyIndex <= 0) return t;
        const idx = t.historyIndex - 1;
        return { ...t, path: t.history[idx], historyIndex: idx };
      })
    );
  };

  const goForward = () => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTabId || t.historyIndex >= t.history.length - 1) return t;
        const idx = t.historyIndex + 1;
        return { ...t, path: t.history[idx], historyIndex: idx };
      })
    );
  };

  const goUp = () => {
    if (activeTab.path === "THIS_PC") return;
    const clean = activeTab.path.replace(/\\+$/, "");
    const idx = clean.lastIndexOf("\\");
    if (idx <= 2) {
      if (clean.length <= 2) navigate("THIS_PC");
      else navigate(clean.slice(0, 3));
    } else {
      navigate(clean.slice(0, idx));
    }
  };

  const addTab = (path = "THIS_PC") => {
    const id = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id, path, history: [path], historyIndex: 0 }]);
    setActiveTabId(id);
  };

  const closeTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tabs.length === 1) return;
    const idx = tabs.findIndex((t) => t.id === id);
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeTabId === id) {
      setActiveTabId(next[Math.max(0, idx - 1)].id);
    }
  };

  const runDeepSearch = async () => {
    if (!searchQuery.trim() || activeTab.path === "THIS_PC") return;
    setLoading(true);
    setIsDeepSearch(true);
    try {
      const res = await invoke<DirListing>("search_directory", {
        root: activeTab.path,
        query: searchQuery,
        maxResults: 250,
      });
      setEntries(res.entries);
      setElapsedUs(res.elapsed_us);
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setLoading(false);
    }
  };

  const openItem = async (entry: FileEntry) => {
    if (entry.is_dir) {
      navigate(entry.path);
    } else {
      try {
        await invoke("open_path", { path: entry.path });
      } catch (e) {
        notify(String(e));
      }
    }
  };

  const handleTrash = async (paths: string[]) => {
    if (!paths.length) return;
    try {
      await invoke("trash_items", { paths });
      notify(`${paths.length} item dipindahkan ke Recycle Bin`);
      loadDirectory(activeTab.path);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleCopy = useCallback(
    async (paths: string[], mode: "copy" | "cut") => {
      if (!paths.length) return;
      setClipboard({ paths, mode });
      if (mode === "copy") {
        try {
          await invoke("copy_files_to_clipboard", { paths });
          notify(`${paths.length} item disalin — siap Ctrl+V di WhatsApp / Explorer!`);
          return;
        } catch (e) {
          console.error(e);
        }
      }
      notify(`${paths.length} item ${mode === "cut" ? "dipotong (Cut)" : "disalin"}`);
    },
    [notify]
  );

  const handlePaste = async () => {
    if (!clipboard || activeTab.path === "THIS_PC") return;
    try {
      const count = await invoke<number>("paste_items", {
        sources: clipboard.paths,
        destDir: activeTab.path,
        mode: clipboard.mode,
      });
      notify(
        `${count} item berhasil di-${clipboard.mode === "cut" ? "pindahkan" : "salin"}`
      );
      if (clipboard.mode === "cut") setClipboard(null);
      loadDirectory(activeTab.path);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleModalSubmit = async () => {
    if (!modal) return;
    try {
      if (modal.type === "newFolder") {
        await invoke("create_folder", {
          parent: activeTab.path,
          name: modal.value,
        });
        notify(`Folder "${modal.value}" dibuat`);
      } else {
        await invoke("rename_item", {
          oldPath: modal.entry.path,
          newName: modal.value,
        });
        notify(`Nama diubah menjadi "${modal.value}"`);
      }
      setModal(null);
      loadDirectory(activeTab.path);
    } catch (e) {
      notify(String(e));
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal || editingAddress) return;
      if (document.activeElement?.tagName === "INPUT") return;

      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.ctrlKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        addTab("THIS_PC");
      } else if (e.ctrlKey && e.key.toLowerCase() === "c" && selectedPaths.length) {
        handleCopy(selectedPaths, "copy");
      } else if (e.ctrlKey && e.key.toLowerCase() === "x" && selectedPaths.length) {
        handleCopy(selectedPaths, "cut");
      } else if (e.ctrlKey && e.key.toLowerCase() === "v" && clipboard) {
        handlePaste();
      } else if (e.key === "Delete" && selectedPaths.length) {
        handleTrash(selectedPaths);
      } else if (e.key === "F2" && primarySelected) {
        setModal({ type: "rename", entry: primarySelected, value: primarySelected.name });
      } else if (e.key === "Enter" && primarySelected) {
        openItem(primarySelected);
      } else if (e.key === "Backspace" || (e.altKey && e.key === "ArrowLeft")) {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, editingAddress, selectedPaths, primarySelected, clipboard, activeTab]);

  // Close context menu on outside click
  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  // Filtered + Sorted Entries (instant in-memory)
  const displayedEntries = useMemo(() => {
    let list = entries;
    if (!isDeepSearch && searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((e) => e.name.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      let cmp = 0;
      if (sortKey === "name") cmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      else if (sortKey === "size") cmp = a.size - b.size;
      else if (sortKey === "modified") cmp = a.modified - b.modified;
      else if (sortKey === "extension") cmp = a.extension.localeCompare(b.extension);
      return sortAsc ? cmp : -cmp;
    });
  }, [entries, searchQuery, isDeepSearch, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const breadcrumbs = useMemo(() => {
    if (activeTab.path === "THIS_PC") return [];
    const clean = activeTab.path.replace(/\\+$/, "");
    const parts = clean.split("\\");
    return parts.map((part, idx) => ({
      label: idx === 0 ? `${part}\\` : part,
      fullPath: idx === 0 ? `${part}\\` : parts.slice(0, idx + 1).join("\\"),
    }));
  }, [activeTab.path]);

  const elapsedLabel =
    elapsedUs < 1000
      ? `${elapsedUs} µs`
      : `${(elapsedUs / 1000).toFixed(2)} ms`;

  return (
    <div className="app-shell">
      {/* Multi-Tab Bar */}
      <div className="tab-bar">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`tab-item ${tab.id === activeTabId ? "active" : ""}`}
            onClick={() => setActiveTabId(tab.id)}
          >
            {tab.path === "THIS_PC" ? (
              <Monitor size={14} color="#60a5fa" />
            ) : (
              <Folder size={14} color="#fbbf24" />
            )}
            <span className="tab-title">{getTabTitle(tab.path)}</span>
            {tabs.length > 1 && (
              <button className="tab-close" onClick={(e) => closeTab(tab.id, e)}>
                <X size={12} />
              </button>
            )}
          </div>
        ))}
        <button className="tab-add" title="Tab Baru (Ctrl+T)" onClick={() => addTab("THIS_PC")}>
          <Plus size={15} />
        </button>
      </div>

      {/* Main Toolbar */}
      <div className="toolbar">
        <button
          className="icon-btn"
          disabled={activeTab.historyIndex <= 0}
          onClick={goBack}
          title="Kembali (Alt+Left)"
        >
          <ArrowLeft size={16} />
        </button>
        <button
          className="icon-btn"
          disabled={activeTab.historyIndex >= activeTab.history.length - 1}
          onClick={goForward}
          title="Maju (Alt+Right)"
        >
          <ArrowRight size={16} />
        </button>
        <button
          className="icon-btn"
          disabled={activeTab.path === "THIS_PC"}
          onClick={goUp}
          title="Naik 1 folder"
        >
          <ArrowUp size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={() => loadDirectory(activeTab.path)}
          title="Refresh"
        >
          <RefreshCw size={15} />
        </button>

        {/* Address Bar / Breadcrumbs */}
        <div
          className="address-bar"
          onClick={() => {
            if (!editingAddress) {
              setAddressDraft(activeTab.path === "THIS_PC" ? "" : activeTab.path);
              setEditingAddress(true);
            }
          }}
        >
          {editingAddress ? (
            <input
              autoFocus
              className="address-input"
              value={addressDraft}
              placeholder="Ketik path (misal D:\Backup_C) lalu Enter..."
              onChange={(e) => setAddressDraft(e.target.value)}
              onBlur={() => setEditingAddress(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const val = addressDraft.trim();
                  setEditingAddress(false);
                  navigate(val || "THIS_PC");
                } else if (e.key === "Escape") {
                  setEditingAddress(false);
                }
              }}
            />
          ) : (
            <div className="breadcrumbs">
              <button
                className="crumb-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate("THIS_PC");
                }}
              >
                This PC
              </button>
              {breadcrumbs.map((b) => (
                <React.Fragment key={b.fullPath}>
                  <ChevronRight size={13} color="#475569" />
                  <button
                    className="crumb-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(b.fullPath);
                    }}
                  >
                    {b.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {/* Instant Filter + Rust Deep Search */}
        <div className="search-box">
          <Search size={14} color="#64748b" />
          <input
            ref={searchInputRef}
            className="search-input"
            value={searchQuery}
            placeholder="Filter cepat / Enter = cari dalam"
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!e.target.value && isDeepSearch) loadDirectory(activeTab.path);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") runDeepSearch();
            }}
          />
          {searchQuery && (
            <button
              className="tab-close"
              onClick={() => {
                setSearchQuery("");
                if (isDeepSearch) loadDirectory(activeTab.path);
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          className={`icon-btn ${viewMode === "list" ? "active" : ""}`}
          onClick={() => setViewMode("list")}
          title="List View"
        >
          <List size={16} />
        </button>
        <button
          className={`icon-btn ${viewMode === "grid" ? "active" : ""}`}
          onClick={() => setViewMode("grid")}
          title="Grid View"
        >
          <LayoutGrid size={16} />
        </button>
        <button
          className={`icon-btn ${showHidden ? "active" : ""}`}
          onClick={() => setShowHidden(!showHidden)}
          title="Tampilkan File Tersembunyi"
        >
          {showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
        <button
          className={`icon-btn ${showPreview ? "active" : ""}`}
          onClick={() => setShowPreview(!showPreview)}
          title="Panel Preview"
        >
          <PanelRight size={16} />
        </button>
      </div>

      {/* Main Split View */}
      <div className="main-body">
        {/* Sidebar */}
        <aside className="sidebar">
          <div className="sidebar-section">
            <div className="sidebar-label">Utama</div>
            <button
              className={`nav-item ${activeTab.path === "THIS_PC" ? "active" : ""}`}
              onClick={() => navigate("THIS_PC")}
            >
              <Monitor size={16} color="#60a5fa" />
              <span>This PC</span>
            </button>
          </div>

          <div className="sidebar-section">
            <div className="sidebar-label">Akses Cepat</div>
            {quickPaths.map((q) => (
              <button
                key={q.path}
                className={`nav-item ${activeTab.path === q.path ? "active" : ""}`}
                onClick={() => navigate(q.path)}
              >
                {renderQuickIcon(q.icon)}
                <span>{q.name}</span>
              </button>
            ))}
          </div>

          <div className="sidebar-section">
            <div className="sidebar-label">Drive</div>
            {drives.map((d) => (
              <button
                key={d.path}
                className={`nav-item ${activeTab.path === d.path ? "active" : ""}`}
                onClick={() => navigate(d.path)}
              >
                <HardDrive size={16} color="#94a3b8" />
                <span>{d.name}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* Center File Area */}
        <main
          className="content-area"
          onContextMenu={(e) => {
            if (activeTab.path === "THIS_PC") return;
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          {activeTab.path !== "THIS_PC" && (
            <div className="action-strip">
              <button
                className="icon-btn"
                onClick={() => setModal({ type: "newFolder", value: "Folder Baru" })}
              >
                <FolderPlus size={15} /> Folder Baru
              </button>
              <button
                className="icon-btn"
                disabled={!selectedPaths.length}
                onClick={() => handleCopy(selectedPaths, "copy")}
                title="Salin file — bisa langsung Ctrl+V ke WhatsApp!"
              >
                <Copy size={14} /> Salin / WA
              </button>
              <button
                className="icon-btn"
                disabled={!selectedPaths.length}
                onClick={() => handleCopy(selectedPaths, "cut")}
              >
                <Scissors size={14} /> Potong
              </button>
              <button
                className="icon-btn"
                disabled={!clipboard}
                onClick={handlePaste}
              >
                <Clipboard size={14} /> Tempel
              </button>
              <button
                className="icon-btn"
                disabled={!primarySelected}
                onClick={() =>
                  primarySelected &&
                  setModal({ type: "rename", entry: primarySelected, value: primarySelected.name })
                }
              >
                <Pencil size={14} /> Ganti Nama
              </button>
              <button
                className="icon-btn"
                disabled={!selectedPaths.length}
                onClick={() => handleTrash(selectedPaths)}
                style={{ color: selectedPaths.length ? "#f87171" : undefined }}
              >
                <Trash2 size={14} /> Hapus
              </button>
            </div>
          )}

          <div className="file-scroll" onClick={() => setSelectedPaths([])}>
            {errorMsg && (
              <div className="empty-state" style={{ color: "#f87171" }}>
                <span>{errorMsg}</span>
              </div>
            )}

            {!errorMsg && activeTab.path === "THIS_PC" && (
              <div className="drives-grid">
                {drives.map((d) => {
                  const used = d.total_bytes - d.free_bytes;
                  const pct = d.total_bytes ? Math.round((used / d.total_bytes) * 100) : 0;
                  return (
                    <div
                      key={d.path}
                      className="drive-card"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(d.path);
                      }}
                    >
                      <div className="drive-header">
                        <HardDrive size={28} color="#60a5fa" />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{d.name}</div>
                          <div style={{ fontSize: 12, color: "#64748b" }}>{d.label}</div>
                        </div>
                      </div>
                      <div className="drive-bar-bg">
                        <div
                          className={`drive-bar-fill ${pct > 85 ? "high" : ""}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="drive-meta">
                        <strong>{formatBytes(d.free_bytes)}</strong> kosong dari{" "}
                        {formatBytes(d.total_bytes)} ({pct}% terpakai)
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!errorMsg && activeTab.path !== "THIS_PC" && !loading && displayedEntries.length === 0 && (
              <div className="empty-state">
                <Folder size={36} color="#334155" />
                <span>Folder ini kosong</span>
              </div>
            )}

            {!errorMsg && activeTab.path !== "THIS_PC" && displayedEntries.length > 0 && viewMode === "list" && (
              <table className="file-table">
                <thead>
                  <tr>
                    <th onClick={() => toggleSort("name")}>
                      Nama {sortKey === "name" ? (sortAsc ? "▲" : "▼") : ""}
                    </th>
                    <th style={{ width: 165 }} onClick={() => toggleSort("modified")}>
                      Diubah {sortKey === "modified" ? (sortAsc ? "▲" : "▼") : ""}
                    </th>
                    <th style={{ width: 90 }} onClick={() => toggleSort("extension")}>
                      Tipe {sortKey === "extension" ? (sortAsc ? "▲" : "▼") : ""}
                    </th>
                    <th style={{ width: 100, textAlign: "right" }} onClick={() => toggleSort("size")}>
                      Ukuran {sortKey === "size" ? (sortAsc ? "▲" : "▼") : ""}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {displayedEntries.map((entry) => {
                    const isSelected = selectedPaths.includes(entry.path);
                    return (
                      <tr
                        key={entry.path}
                        className={`file-row ${isSelected ? "selected" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (e.ctrlKey) {
                            setSelectedPaths((prev) =>
                              prev.includes(entry.path)
                                ? prev.filter((p) => p !== entry.path)
                                : [...prev, entry.path]
                            );
                          } else {
                            setSelectedPaths([entry.path]);
                          }
                        }}
                        onDoubleClick={() => openItem(entry)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedPaths.includes(entry.path)) {
                            setSelectedPaths([entry.path]);
                          }
                          setContextMenu({ x: e.clientX, y: e.clientY, entry });
                        }}
                      >
                        <td>
                          <div className="file-name-cell">
                            {renderFileIcon(entry, 17)}
                            <span className="file-name-text">{entry.name}</span>
                          </div>
                        </td>
                        <td style={{ color: "#94a3b8" }}>{formatDate(entry.modified)}</td>
                        <td style={{ color: "#64748b", textTransform: "uppercase", fontSize: 11.5 }}>
                          {entry.is_dir ? "Folder" : entry.extension || "File"}
                        </td>
                        <td style={{ textAlign: "right", color: "#94a3b8" }}>
                          {entry.is_dir ? "—" : formatBytes(entry.size)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {!errorMsg && activeTab.path !== "THIS_PC" && displayedEntries.length > 0 && viewMode === "grid" && (
              <div className="file-grid">
                {displayedEntries.map((entry) => {
                  const isSelected = selectedPaths.includes(entry.path);
                  return (
                    <div
                      key={entry.path}
                      className={`grid-card ${isSelected ? "selected" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPaths([entry.path]);
                      }}
                      onDoubleClick={() => openItem(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedPaths([entry.path]);
                        setContextMenu({ x: e.clientX, y: e.clientY, entry });
                      }}
                    >
                      {renderFileIcon(entry, 38)}
                      <span className="grid-name">{entry.name}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* Preview Panel */}
        {showPreview && (
          <aside className="preview-panel">
            <div style={{ fontWeight: 600, fontSize: 13 }}>Preview & Detail</div>
            {!primarySelected ? (
              <div style={{ color: "#64748b", fontSize: 12 }}>
                Pilih file atau folder untuk melihat detail dan pratinjau instan.
              </div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {renderFileIcon(primarySelected, 28)}
                  <div style={{ fontWeight: 600, wordBreak: "break-word" }}>
                    {primarySelected.name}
                  </div>
                </div>

                {preview.kind === "image" && (
                  <img className="preview-img" src={preview.content} alt={primarySelected.name} />
                )}
                {preview.kind === "text" && (
                  <pre className="preview-code">{preview.content}</pre>
                )}

                <div className="preview-meta">
                  <div>
                    <strong>Tipe:</strong>{" "}
                    {primarySelected.is_dir ? "Folder" : primarySelected.extension.toUpperCase() || "File"}
                  </div>
                  {!primarySelected.is_dir && (
                    <div>
                      <strong>Ukuran:</strong> {formatBytes(primarySelected.size)}
                    </div>
                  )}
                  <div>
                    <strong>Diubah:</strong> {formatDate(primarySelected.modified)}
                  </div>
                  <div style={{ wordBreak: "break-all" }}>
                    <strong>Lokasi:</strong> {primarySelected.path}
                  </div>
                </div>

                <button
                  className="btn-ghost"
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                  onClick={() => invoke("reveal_in_explorer", { path: primarySelected.path })}
                >
                  <ExternalLink size={14} /> Buka di Explorer Windows
                </button>
              </>
            )}
          </aside>
        )}
      </div>

      {/* Status Bar */}
      <footer className="status-bar">
        <div style={{ display: "flex", gap: 14 }}>
          <span>
            {activeTab.path === "THIS_PC"
              ? `${drives.length} drive`
              : `${displayedEntries.length} item`}
          </span>
          {selectedPaths.length > 0 && <span>{selectedPaths.length} dipilih</span>}
          {isDeepSearch && <span style={{ color: "#60a5fa" }}>Hasil pencarian Rust</span>}
        </div>
        <div className="speed-badge" title="Waktu baca folder oleh backend Rust">
          <Zap size={12} /> Rust: {elapsedLabel}
        </div>
      </footer>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="context-menu"
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 210),
            top: Math.min(contextMenu.y, window.innerHeight - 260),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.entry && (
            <>
              <button
                className="context-item"
                onClick={() => {
                  openItem(contextMenu.entry!);
                  setContextMenu(null);
                }}
              >
                <ExternalLink size={14} /> Buka
              </button>
              <button
                className="context-item"
                onClick={() => {
                  handleCopy(selectedPaths, "copy");
                  setContextMenu(null);
                }}
              >
                <Copy size={14} /> Salin / Kirim ke WA (Ctrl+C)
              </button>
              <button
                className="context-item"
                onClick={() => {
                  handleCopy(selectedPaths, "cut");
                  setContextMenu(null);
                }}
              >
                <Scissors size={14} /> Potong (Ctrl+X)
              </button>
              <button
                className="context-item"
                onClick={() => {
                  setModal({
                    type: "rename",
                    entry: contextMenu.entry!,
                    value: contextMenu.entry!.name,
                  });
                  setContextMenu(null);
                }}
              >
                <Pencil size={14} /> Ganti Nama (F2)
              </button>
              <button
                className="context-item"
                onClick={() => {
                  navigator.clipboard.writeText(contextMenu.entry!.path);
                  notify("Path disalin ke clipboard");
                  setContextMenu(null);
                }}
              >
                <Clipboard size={14} /> Salin Path
              </button>
              <button
                className="context-item"
                onClick={() => {
                  invoke("reveal_in_explorer", { path: contextMenu.entry!.path });
                  setContextMenu(null);
                }}
              >
                <Folder size={14} /> Tampilkan di Explorer Windows
              </button>
              <div className="context-sep" />
              <button
                className="context-item danger"
                onClick={() => {
                  handleTrash(selectedPaths);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={14} /> Hapus ke Recycle Bin
              </button>
            </>
          )}

          {!contextMenu.entry && (
            <>
              <button
                className="context-item"
                onClick={() => {
                  setModal({ type: "newFolder", value: "Folder Baru" });
                  setContextMenu(null);
                }}
              >
                <FolderPlus size={14} /> Folder Baru
              </button>
              {clipboard && (
                <button
                  className="context-item"
                  onClick={() => {
                    handlePaste();
                    setContextMenu(null);
                  }}
                >
                  <Clipboard size={14} /> Tempel ({clipboard.paths.length} item)
                </button>
              )}
              <button
                className="context-item"
                onClick={() => {
                  loadDirectory(activeTab.path);
                  setContextMenu(null);
                }}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            </>
          )}
        </div>
      )}

      {/* Modal */}
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">
              {modal.type === "newFolder" ? "Buat Folder Baru" : "Ganti Nama"}
            </div>
            <input
              autoFocus
              className="modal-input"
              value={modal.value}
              onChange={(e) => setModal({ ...modal, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleModalSubmit();
                if (e.key === "Escape") setModal(null);
              }}
            />
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setModal(null)}>
                Batal
              </button>
              <button className="btn-primary" onClick={handleModalSubmit}>
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
