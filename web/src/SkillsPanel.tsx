import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, Skeleton } from './components';
import { Icon } from './icons';
import {
  api,
  formatAge,
  type SkillBrowseResult,
  type SkillDetail,
  type SkillFile,
  type SkillRootInfo,
  type SkillSource,
  type SkillSummary,
} from './lib/api';
import { useI18n } from './lib/i18n';
import { MarkdownPreview } from './lib/markdown';
import { useUI } from './ui';

type Props = {
  skills: SkillSummary[];
  roots: SkillRootInfo[];
  loading: boolean;
  error: string | null;
  createOpen: boolean;
  onCloseCreate: () => void;
  onOpenCreate: () => void;
  importOpen: boolean;
  onCloseImport: () => void;
  onReload: () => Promise<void>;
  onUseInAutomation: (skill: SkillSummary) => void;
};

const SOURCE_LABELS: Record<SkillSource, string> = {
  agents: 'Agents',
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
};

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

function formatIsoAge(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return formatAge(Math.max(0, Math.floor((Date.now() - ms) / 1000)));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

function uniqueSourceBadges(skill: SkillSummary): { source: SkillSource; isSymlink: boolean }[] {
  const map = new Map<SkillSource, boolean>();
  for (const ref of skill.sources) {
    const prev = map.get(ref.source);
    // If any entry for this source is a real dir, mark isSymlink=false
    if (prev === undefined) {
      map.set(ref.source, ref.isSymlink);
    } else if (!ref.isSymlink) {
      map.set(ref.source, false);
    }
  }
  return Array.from(map.entries()).map(([source, isSymlink]) => ({ source, isSymlink }));
}

type SkillFileDraft = {
  id: number;
  path: string;
  content: string;
};

const SKILL_TAB = '__skill__';

function parseSkillMarkdownMeta(raw: string): { name: string; description: string } {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) return { name: '', description: '' };
  const fields: Record<string, string> = {};
  let activeKey: string | null = null;
  for (const line of (match[1] ?? '').split('\n')) {
    if (activeKey && /^\s+/.test(line)) {
      const part = line.trim();
      fields[activeKey] = fields[activeKey] ? `${fields[activeKey]} ${part}` : part;
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      activeKey = null;
      continue;
    }
    const key = kv[1].toLowerCase();
    let value = (kv[2] ?? '').trim();
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      fields[key] = '';
      activeKey = key;
      continue;
    }
    activeKey = null;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return {
    name: (fields.name ?? '').trim(),
    description: (fields.description ?? '').trim(),
  };
}

type ImportedFolderData = {
  folderName: string;
  skillContent: string | null;
  files: { path: string; content: string }[];
};

async function readSkillFolderFiles(fileList: File[]): Promise<ImportedFolderData> {
  let skillContent: string | null = null;
  let folderName = '';
  const files: { path: string; content: string }[] = [];
  for (const file of fileList) {
    const rawRel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    const parts = rawRel.split('/').filter(Boolean);
    if (parts.length > 1) folderName = folderName || parts[0];
    const rel = parts.length > 1 ? parts.slice(1).join('/') : parts[0] ?? '';
    if (!rel || rel.split('/').some((segment) => !segment || segment.startsWith('.'))) {
      continue;
    }
    if (file.size > 512 * 1024) continue;
    if (rel.toLowerCase() === 'skill.md' && !rel.includes('/')) {
      skillContent = await file.text();
      continue;
    }
    const content = await file.text();
    if (content.includes('\0')) continue;
    files.push({ path: rel, content });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { folderName, skillContent, files };
}

const DEFAULT_NEW_CONTENT = `## When to use
Describe when an agent should activate this skill.

## Instructions
1. Step-by-step instructions for the agent.
2. Output format and constraints.
`;

export function SkillsPanel({
  skills,
  roots,
  loading,
  error,
  createOpen,
  onCloseCreate,
  onOpenCreate,
  importOpen,
  onCloseImport,
  onReload,
  onUseInAutomation,
}: Props) {
  const { t } = useI18n();
  const { toast, confirm } = useUI();

  const [sourceFilter, setSourceFilter] = useState<'all' | SkillSource>('all');
  const [originFilter, setOriginFilter] = useState<'app' | 'all'>('app');
  const [search, setSearch] = useState('');

  // Drawer state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'preview' | 'edit'>('preview');
  const [editContent, setEditContent] = useState('');
  const [editFiles, setEditFiles] = useState<SkillFileDraft[]>([]);
  const [editActiveFile, setEditActiveFile] = useState(SKILL_TAB);
  const [editSymlinks, setEditSymlinks] = useState<SkillSource[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [newDescription, setNewDescription] = useState('');
  const [newSource, setNewSource] = useState<SkillSource>('agents');
  const [newSymlinks, setNewSymlinks] = useState<SkillSource[]>([]);
  const [newContent, setNewContent] = useState(DEFAULT_NEW_CONTENT);
  const [newFiles, setNewFiles] = useState<SkillFileDraft[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Import modal state
  const [importPath, setImportPath] = useState('');
  const [importSlug, setImportSlug] = useState('');
  const [importLink, setImportLink] = useState(true);
  const [importSource, setImportSource] = useState<SkillSource>('agents');
  const [importSymlinks, setImportSymlinks] = useState<SkillSource[]>([]);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [browseData, setBrowseData] = useState<SkillBrowseResult | null>(null);

  const fileIdRef = useRef(1);
  const createFolderInputRef = useRef<HTMLInputElement | null>(null);

  const makeFileDrafts = useCallback((files: SkillFile[] | undefined): SkillFileDraft[] => {
    return (files ?? []).map((file) => ({
      id: fileIdRef.current++,
      path: file.path,
      content: file.content,
    }));
  }, []);

  const visibleRoots = useMemo(
    () => roots.filter((r) => r.exists || r.source === 'agents'),
    [roots],
  );

  const appCreatedCount = useMemo(
    () => skills.filter((skill) => skill.createdByApp).length,
    [skills],
  );

  const originSkills = useMemo(
    () => (originFilter === 'app' ? skills.filter((skill) => skill.createdByApp) : skills),
    [originFilter, skills],
  );

  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = { all: originSkills.length };
    for (const root of visibleRoots) counts[root.source] = 0;
    for (const skill of originSkills) {
      const seen = new Set<SkillSource>();
      for (const ref of skill.sources) {
        if (!seen.has(ref.source)) {
          seen.add(ref.source);
          counts[ref.source] = (counts[ref.source] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [originSkills, visibleRoots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return originSkills.filter((skill) => {
      if (
        originFilter === 'all' &&
        sourceFilter !== 'all' &&
        !skill.sources.some((ref) => ref.source === sourceFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.displayFilePath.toLowerCase().includes(q) ||
        skill.sources.some((ref) => SOURCE_LABELS[ref.source].toLowerCase().includes(q))
      );
    });
  }, [originFilter, originSkills, sourceFilter, search]);

  const initialSymlinksFor = useCallback((skill: SkillDetail): SkillSource[] => {
    const list: SkillSource[] = [];
    for (const ref of skill.sources) {
      if (ref.source !== skill.primarySource && !list.includes(ref.source)) {
        list.push(ref.source);
      }
    }
    return list;
  }, []);

  const openSkill = useCallback(
    async (skillId: string, mode: 'preview' | 'edit' = 'preview') => {
      setSelectedId(skillId);
      setDrawerMode(mode);
      setDetailLoading(true);
      setEditError(null);
      try {
        const loaded = await api.skills.get(skillId);
        setDetail(loaded);
        setEditContent(loaded.content);
        setEditFiles(makeFileDrafts(loaded.files));
        setEditActiveFile(SKILL_TAB);
        setEditSymlinks(initialSymlinksFor(loaded));
      } catch (err) {
        setDetail(null);
        toast(err instanceof Error ? err.message : String(err), 'danger');
        setSelectedId(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [initialSymlinksFor, makeFileDrafts, toast],
  );

  const closeDrawer = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
    setEditFiles([]);
    setEditActiveFile(SKILL_TAB);
    setEditError(null);
    setDrawerMode('preview');
  }, []);

  // Reset import form whenever modal opens
  useEffect(() => {
    if (!importOpen) return;
    setImportPath('');
    setImportSlug('');
    setImportLink(true);
    setImportSource('agents');
    setImportSymlinks(roots.map((root) => root.source));
    setImportError(null);
    setBrowseOpen(false);
    setBrowseData(null);
    setBrowseError(null);
    setBrowseLoading(false);
  }, [importOpen, roots]);

  // Reset create form whenever modal opens
  useEffect(() => {
    if (!createOpen) return;
    setNewName('');
    setNewSlug('');
    setSlugTouched(false);
    setNewDescription('');
    setNewSource('agents');
    // Default symlinks to every other agent skill directory.
    setNewSymlinks(
      roots.map((root) => root.source).filter((source) => source !== 'agents'),
    );
    setNewContent(DEFAULT_NEW_CONTENT);
    setNewFiles([]);
    setCreateError(null);
  }, [createOpen, roots]);

  const activeDraft = useMemo(
    () => editFiles.find((file) => `file:${file.id}` === editActiveFile) ?? null,
    [editActiveFile, editFiles],
  );

  const isDirty = useMemo(() => {
    if (!detail) return false;
    if (editContent !== detail.content) return true;
    const origFiles = JSON.stringify(
      [...(detail.files ?? [])].sort((a, b) => a.path.localeCompare(b.path)),
    );
    const currFiles = JSON.stringify(
      [...editFiles]
        .map((file) => ({ path: file.path, content: file.content }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    );
    if (origFiles !== currFiles) return true;
    const orig = [...initialSymlinksFor(detail)].sort().join(',');
    const curr = [...editSymlinks].sort().join(',');
    return orig !== curr;
  }, [detail, editContent, editFiles, editSymlinks, initialSymlinksFor]);

  const addEditFile = useCallback(() => {
    const id = fileIdRef.current++;
    setEditFiles((prev) => [...prev, { id, path: '', content: '' }]);
    setEditActiveFile(`file:${id}`);
  }, []);

  const removeEditFile = useCallback((id: number) => {
    setEditFiles((prev) => prev.filter((file) => file.id !== id));
    setEditActiveFile((current) => (current === `file:${id}` ? SKILL_TAB : current));
  }, []);

  const updateEditFile = useCallback(
    (id: number, patch: Partial<Pick<SkillFileDraft, 'path' | 'content'>>) => {
      setEditFiles((prev) =>
        prev.map((file) => (file.id === id ? { ...file, ...patch } : file)),
      );
    },
    [],
  );

  const saveEdit = useCallback(async () => {
    if (!detail || savingEdit) return;
    const files = editFiles.map((file) => ({ path: file.path.trim(), content: file.content }));
    if (files.some((file) => !file.path)) {
      setEditError(
        t('Every additional file needs a path.', 'Cada archivo adicional necesita una ruta.'),
      );
      return;
    }
    if (new Set(files.map((file) => file.path)).size !== files.length) {
      setEditError(
        t('Duplicate file paths are not allowed.', 'No se permiten rutas de archivo duplicadas.'),
      );
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const activePath = activeDraft?.path.trim();
      const updated = await api.skills.update(detail.id, {
        content: editContent,
        symlinkTo: editSymlinks,
        files,
      });
      setDetail(updated);
      setEditContent(updated.content);
      const nextFiles = makeFileDrafts(updated.files);
      setEditFiles(nextFiles);
      const nextActive = activePath
        ? nextFiles.find((file) => file.path === activePath)
        : null;
      setEditActiveFile(nextActive ? `file:${nextActive.id}` : SKILL_TAB);
      setEditSymlinks(initialSymlinksFor(updated));
      toast(t('Skill saved', 'Skill guardada'), 'ok');
      await onReload();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEdit(false);
    }
  }, [
    detail,
    savingEdit,
    editFiles,
    activeDraft,
    editContent,
    editSymlinks,
    makeFileDrafts,
    initialSymlinksFor,
    toast,
    t,
    onReload,
  ]);

  // Keyboard shortcuts: Escape closes modal/drawer; Cmd/Ctrl+S saves in edit mode
  useEffect(() => {
    if (!selectedId && !createOpen && !importOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (importOpen && !importing) {
          event.preventDefault();
          onCloseImport();
        } else if (createOpen && !creating) {
          event.preventDefault();
          onCloseCreate();
        } else if (selectedId && !savingEdit) {
          event.preventDefault();
          closeDrawer();
        }
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 's' &&
        selectedId &&
        drawerMode === 'edit' &&
        isDirty
      ) {
        event.preventDefault();
        void saveEdit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, createOpen, importOpen, creating, importing, savingEdit, drawerMode, isDirty, onCloseCreate, onCloseImport, closeDrawer, saveEdit]);

  const addNewFile = () => {
    const id = fileIdRef.current++;
    setNewFiles((prev) => [...prev, { id, path: '', content: '' }]);
  };

  const removeNewFile = (id: number) => {
    setNewFiles((prev) => prev.filter((file) => file.id !== id));
  };

  const updateNewFile = (
    id: number,
    patch: Partial<Pick<SkillFileDraft, 'path' | 'content'>>,
  ) => {
    setNewFiles((prev) => prev.map((file) => (file.id === id ? { ...file, ...patch } : file)));
  };

  const handleImportFolder = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (fileList.length === 0) return;
    const { folderName, skillContent, files } = await readSkillFolderFiles(fileList);
    const imported: SkillFileDraft[] = files.map((file) => ({
      id: fileIdRef.current++,
      ...file,
    }));

    if (skillContent !== null) {
      setNewContent(skillContent);
      const meta = parseSkillMarkdownMeta(skillContent);
      const fallbackName = folderName || meta.name;
      if (!newName.trim() && fallbackName) {
        setNewName(meta.name || fallbackName);
        if (!slugTouched) setNewSlug(slugify(folderName || meta.name || fallbackName));
      }
      if (!newDescription.trim() && meta.description) {
        setNewDescription(meta.description);
      }
    } else if (!newName.trim() && folderName) {
      setNewName(folderName);
      if (!slugTouched) setNewSlug(slugify(folderName));
    }

    if (imported.length > 0) {
      const importedPaths = new Set(imported.map((file) => file.path));
      setNewFiles((prev) => [
        ...prev.filter((file) => !importedPaths.has(file.path)),
        ...imported,
      ]);
    }
  };

  const loadBrowse = async (targetPath: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const result = await api.skills.browse(targetPath);
      setBrowseData(result);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : String(err));
    } finally {
      setBrowseLoading(false);
    }
  };

  const openBrowse = () => {
    setBrowseOpen(true);
    void loadBrowse(importPath.trim() || '~');
  };

  const selectBrowsedFolder = () => {
    if (!browseData) return;
    setImportPath(browseData.displayPath);
    if (!importSlug.trim()) {
      const folder = browseData.path.split('/').filter(Boolean).pop() ?? '';
      setImportSlug(slugify(folder));
    }
    setBrowseOpen(false);
    setImportError(null);
  };

  const handleImportSubmit = async () => {
    const cleanPath = importPath.trim();
    if (!cleanPath) {
      setImportError(
        t('Enter the local folder path to import.', 'Ingresá la ruta local de la carpeta a importar.'),
      );
      return;
    }
    if (importLink && importSymlinks.length === 0) {
      setImportError(
        t('Choose at least one directory for the symlinks.', 'Elegí al menos un directorio para los symlinks.'),
      );
      return;
    }
    setImportError(null);
    setImporting(true);
    let created: SkillDetail;
    try {
      created = await api.skills.import({
        path: cleanPath,
        slug: importSlug.trim() || undefined,
        source: importSource,
        symlinkTo: importLink
          ? importSymlinks
          : importSymlinks.filter((source) => source !== importSource),
        link: importLink,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      setImporting(false);
      return;
    }

    try {
      toast(t('Skill imported', 'Skill importada'), 'ok');
      onCloseImport();
      await onReload();
      setSelectedId(created.id);
      setDetail(created);
      setEditContent(created.content);
      setEditFiles(makeFileDrafts(created.files));
      setEditActiveFile(SKILL_TAB);
      setEditSymlinks(initialSymlinksFor(created));
      setDrawerMode('preview');
    } finally {
      setImporting(false);
    }
  };

  const handleCreate = async () => {
    const cleanName = newName.trim();
    const cleanSlug = slugify(slugTouched ? newSlug : cleanName);
    if (!cleanName || !cleanSlug) {
      setCreateError(t('Skill name is required.', 'El nombre de la skill es obligatorio.'));
      return;
    }
    const files = newFiles.map((file) => ({ path: file.path.trim(), content: file.content }));
    if (files.some((file) => !file.path)) {
      setCreateError(
        t('Every additional file needs a path.', 'Cada archivo adicional necesita una ruta.'),
      );
      return;
    }
    if (new Set(files.map((file) => file.path)).size !== files.length) {
      setCreateError(
        t('Duplicate file paths are not allowed.', 'No se permiten rutas de archivo duplicadas.'),
      );
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.skills.create({
        name: cleanName,
        slug: cleanSlug,
        description: newDescription.trim(),
        content: newContent,
        source: newSource,
        symlinkTo: newSymlinks.filter((s) => s !== newSource),
        files,
      });
      toast(t('Skill created', 'Skill creada'), 'ok');
      onCloseCreate();
      await onReload();
      setSelectedId(created.id);
      setDetail(created);
      setEditContent(created.content);
      setEditFiles(makeFileDrafts(created.files));
      setEditActiveFile(SKILL_TAB);
      setEditSymlinks(initialSymlinksFor(created));
      setDrawerMode('preview');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (skill: SkillSummary) => {
    const message = skill.isExternalSymlink
      ? t(
          'This skill symlinks to an external folder ({path}). Only the symlinks inside agent skill directories will be removed; your external files will stay intact.',
          'Esta skill enlaza a una carpeta externa ({path}). Solo se eliminarán los symlinks en los directorios de agentes; tus archivos originales permanecerán intactos.',
          { path: skill.displayRealFilePath },
        )
      : t(
          'Delete "{name}" ({path}) and any symlinks pointing to it? This removes the folder from disk.',
          '¿Eliminar "{name}" ({path}) y cualquier symlink que apunte a ella? Esto borra la carpeta del disco.',
          { name: skill.name, path: skill.displayFilePath },
        );

    const ok = await confirm({
      title: t('Delete skill', 'Eliminar skill'),
      message,
      confirmLabel: skill.isExternalSymlink
        ? t('Remove symlinks', 'Quitar symlinks')
        : t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await api.skills.remove(skill.id);
      toast(
        res.keptExternalTarget
          ? t('Skill symlinks removed (external folder kept)', 'Symlinks eliminados (carpeta externa conservada)')
          : t('Skill deleted', 'Skill eliminada'),
        'ok',
      );
      if (selectedId === skill.id) closeDrawer();
      await onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'danger');
    }
  };

  const copyPath = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(t('Path copied', 'Ruta copiada'), 'ok');
    } catch {
      toast(t('Unable to copy path', 'No se pudo copiar la ruta'), 'danger');
    }
  };

  const toggleSymlinkInList = (
    list: SkillSource[],
    target: SkillSource,
    setter: (next: SkillSource[]) => void,
  ) => {
    setter(list.includes(target) ? list.filter((s) => s !== target) : [...list, target]);
  };

  const handleTextareaKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    value: string,
    onChange: (next: string) => void,
  ) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(updated);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  const effectiveSlug = slugify(slugTouched ? newSlug : newName);
  const selectedRootInfo = roots.find((r) => r.source === newSource);
  const targetPreviewPath = `${selectedRootInfo?.displayDir ?? '~/.agents/skills'}/${effectiveSlug || 'my-skill'}/SKILL.md`;

  return (
    <>
      {error && <div className="alert">{error}</div>}

      <div className="auto-bar skill-filter-bar">
        <div className="auto-bar-left">
          <div
            className="auto-status-pills skill-origin-pills"
            role="tablist"
            aria-label={t('Filter skills by origin', 'Filtrar skills por origen')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={originFilter === 'app'}
              className={`auto-filter-pill${originFilter === 'app' ? ' is-active' : ''}`}
              onClick={() => {
                setOriginFilter('app');
                setSourceFilter('all');
              }}
            >
              <span>{t('Installed by app', 'Instaladas por la app')}</span>
              <span className="auto-pill-count mono">{appCreatedCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={originFilter === 'all'}
              className={`auto-filter-pill${originFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setOriginFilter('all')}
            >
              <span>{t('All skills', 'Todas las skills')}</span>
              <span className="auto-pill-count mono">{skills.length}</span>
            </button>
          </div>
          {originFilter === 'all' && (
          <div className="auto-status-pills" role="tablist" aria-label={t('Filter by directory', 'Filtrar por directorio')}>
            <button
              type="button"
              role="tab"
              aria-selected={sourceFilter === 'all'}
              className={`auto-filter-pill${sourceFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setSourceFilter('all')}
            >
              <span>{t('All', 'Todas')}</span>
              <span className="auto-pill-count mono">{sourceCounts.all ?? 0}</span>
            </button>
            {visibleRoots.map((root) => (
              <button
                key={root.source}
                type="button"
                role="tab"
                aria-selected={sourceFilter === root.source}
                className={`auto-filter-pill${sourceFilter === root.source ? ' is-active' : ''}`}
                title={root.displayDir}
                onClick={() => setSourceFilter(root.source)}
              >
                <span>{root.label}</span>
                <span className="auto-pill-count mono">{sourceCounts[root.source] ?? 0}</span>
              </button>
            ))}
          </div>
          )}
        </div>

        <div className="auto-bar-right">
          <div className="auto-search skill-search">
            <Icon name="search" width={13} height={13} />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Filter skills by name, path, or description…', 'Filtrar skills por nombre, ruta o descripción…')}
              aria-label={t('Filter skills', 'Filtrar skills')}
            />
            {search && (
              <button
                type="button"
                className="auto-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear filter', 'Limpiar filtro')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>
        </div>
      </div>

      {loading && skills.length === 0 ? (
        <div className="skill-grid">
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
        </div>
      ) : skills.length === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="sparkles"
            title={t('No local skills found', 'No se encontraron skills locales')}
            description={t(
              'Create a SKILL.md in ~/.agents/skills to share reusable agent instructions across Claude, Codex, Gemini, and Automations.',
              'Crea un archivo SKILL.md en ~/.agents/skills para compartir instrucciones reutilizables entre Claude, Codex, Gemini y Automatizaciones.',
            )}
            action={
              <button
                className="btn btn-primary"
                type="button"
                onClick={onOpenCreate}
              >
                <Icon name="plus" width={13} height={13} />
                <span>{t('Create your first skill', 'Crea tu primera skill')}</span>
              </button>
            }
          />
        </div>
      ) : originFilter === 'app' && appCreatedCount === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="sparkles"
            title={t('No skills installed by the app yet', 'Todavía no hay skills instaladas por la app')}
            description={t(
              'Skills installed from this app appear here. You can still browse every local skill.',
              'Las skills instaladas desde esta app aparecen acá. Igual podés ver todas las skills locales.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => setOriginFilter('all')}
              >
                {t('Show all skills', 'Ver todas las skills')}
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="search"
            title={t('No matching skills', 'No hay skills que coincidan')}
            description={t(
              'Try clearing the search query or switching directory filters.',
              'Prueba limpiar el filtro de búsqueda o cambiar de directorio.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  setSourceFilter('all');
                  setSearch('');
                }}
              >
                {t('Reset filters', 'Restablecer filtros')}
              </button>
            }
          />
        </div>
      ) : (
        <div className="skill-grid">
          {filtered.map((skill) => {
            const badges = uniqueSourceBadges(skill);
            return (
              <article
                key={skill.id}
                className={`skill-card${selectedId === skill.id ? ' is-selected' : ''}`}
              >
                <div className="skill-card-head">
                  <button
                    type="button"
                    className="skill-card-title-btn"
                    onClick={() => void openSkill(skill.id, 'preview')}
                  >
                    <span className="skill-title-meta">
                      <span className="skill-name-row">
                        <strong className="skill-name">{skill.name}</strong>
                        {skill.slug !== skill.name && (
                          <span className="skill-slug mono">{skill.slug}</span>
                        )}
                      </span>
                      <span className="skill-path mono" title={skill.displayRealFilePath}>
                        {skill.displayFilePath}
                      </span>
                    </span>
                  </button>

                  <div className="skill-card-actions">
                    <button
                      type="button"
                      className="auto-icon-btn"
                      title={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      aria-label={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      onClick={() => onUseInAutomation(skill)}
                    >
                      <Icon name="sparkles" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn"
                      title={t('Edit SKILL.md', 'Editar SKILL.md')}
                      aria-label={t('Edit SKILL.md', 'Editar SKILL.md')}
                      onClick={() => void openSkill(skill.id, 'edit')}
                    >
                      <Icon name="edit" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn is-danger"
                      title={t('Delete skill', 'Eliminar skill')}
                      aria-label={t('Delete skill', 'Eliminar skill')}
                      onClick={() => void handleDelete(skill)}
                    >
                      <Icon name="trash" width={13} height={13} />
                    </button>
                  </div>
                </div>

                <p className="skill-card-desc">
                  {skill.description || (
                    <span className="muted">
                      {t('No description in frontmatter.', 'Sin descripción en el frontmatter.')}
                    </span>
                  )}
                </p>

                <div className="skill-card-foot">
                  <div className="skill-source-list">
                    {badges.map((badge) => (
                      <span
                        key={badge.source}
                        className={`skill-source-pill is-${badge.source}${badge.isSymlink ? ' is-link' : ''}`}
                        title={
                          badge.isSymlink
                            ? t('{label} (symlink)', '{label} (symlink)', {
                                label: SOURCE_LABELS[badge.source],
                              })
                            : SOURCE_LABELS[badge.source]
                        }
                      >
                        {SOURCE_LABELS[badge.source]}
                      </span>
                    ))}
                    {skill.isExternalSymlink && (
                      <span
                        className="skill-source-pill is-external"
                        title={skill.displayRealFilePath}
                      >
                        <Icon name="external" width={10} height={10} />
                        <span>{t('External', 'Externa')}</span>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="skill-open-link"
                    onClick={() => void openSkill(skill.id, 'preview')}
                  >
                    <span className="skill-meta-age">{formatIsoAge(skill.updatedAt)}</span>
                    <Icon name="arrow-right" width={11} height={11} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Slide-over Skill Viewer / Editor Drawer */}
      {selectedId && (
        <div className="drawer-backdrop" onClick={() => !savingEdit && closeDrawer()}>
          <aside
            className="drawer skill-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={detail?.name ?? t('Skill details', 'Detalles de la skill')}
          >
            <header className="drawer-head">
              <div className="skill-drawer-title">
                <div className="skill-drawer-title-row">
                  <h2>{detail?.name ?? t('Loading skill…', 'Cargando skill…')}</h2>
                  {detail && (
                    <span className="skill-drawer-size mono">
                      {formatBytes(detail.sizeBytes)}
                    </span>
                  )}
                </div>
                {detail && (
                  <button
                    type="button"
                    className="skill-drawer-path mono"
                    onClick={() => void copyPath(detail.realFilePath)}
                    title={t('Copy real path to clipboard', 'Copiar ruta real al portapapeles')}
                  >
                    <Icon name="folder" width={11} height={11} />
                    <span>{detail.displayRealFilePath}</span>
                    <Icon name="copy" width={10} height={10} />
                  </button>
                )}
              </div>

              <div className="auto-drawer-actions">
                {detail && (
                  <>
                    <div className="skill-mode-toggle" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={drawerMode === 'preview'}
                        className={`skill-mode-btn${drawerMode === 'preview' ? ' is-active' : ''}`}
                        onClick={() => setDrawerMode('preview')}
                      >
                        <Icon name="eye" width={12} height={12} />
                        <span>{t('Preview', 'Vista previa')}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={drawerMode === 'edit'}
                        className={`skill-mode-btn${drawerMode === 'edit' ? ' is-active' : ''}`}
                        onClick={() => setDrawerMode('edit')}
                      >
                        <Icon name="code" width={12} height={12} />
                        <span>{t('Edit', 'Editar')}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      onClick={() => {
                        onUseInAutomation(detail);
                        closeDrawer();
                      }}
                    >
                      <Icon name="sparkles" width={12} height={12} />
                      <span>{t('Automate', 'Automatizar')}</span>
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn is-danger"
                      title={t('Delete skill', 'Eliminar skill')}
                      aria-label={t('Delete skill', 'Eliminar skill')}
                      onClick={() => void handleDelete(detail)}
                    >
                      <Icon name="trash" width={13} height={13} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={closeDrawer}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            {detail && (
              <div className="skill-drawer-meta-bar">
                <div className="skill-drawer-meta-group">
                  <span className="skill-drawer-meta-label">
                    {drawerMode === 'edit'
                      ? t('Active in directories (click to toggle symlinks)', 'Activa en directorios (clic para enlazar)')
                      : t('Active in', 'Activa en')}
                  </span>
                  <div className="skill-source-list">
                    {drawerMode === 'edit' ? (
                      visibleRoots.map((root) => {
                        const isPrimary = root.source === detail.primarySource;
                        const active = isPrimary || editSymlinks.includes(root.source);
                        return (
                          <button
                            key={root.source}
                            type="button"
                            disabled={isPrimary}
                            className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                            title={
                              isPrimary
                                ? t('Primary location ({dir})', 'Ubicación principal ({dir})', {
                                    dir: root.displayDir,
                                  })
                                : root.displayDir
                            }
                            onClick={() =>
                              toggleSymlinkInList(editSymlinks, root.source, setEditSymlinks)
                            }
                          >
                            {active && <Icon name="check" width={10} height={10} />}
                            <span>{root.label}</span>
                          </button>
                        );
                      })
                    ) : (
                      uniqueSourceBadges(detail).map((badge) => (
                        <span
                          key={badge.source}
                          className={`skill-source-pill is-${badge.source}${badge.isSymlink ? ' is-link' : ''}`}
                        >
                          {SOURCE_LABELS[badge.source]}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className={`skill-drawer-body${drawerMode === 'edit' ? ' is-editing' : ''}`}>
              {detailLoading || !detail ? (
                <Skeleton lines={8} height={18} />
              ) : drawerMode === 'preview' ? (
                <div className="skill-preview-wrap">
                  {detail.description && (
                    <div className="skill-preview-summary">
                      <span className="skill-preview-summary-label">
                        {t('Description', 'Descripción')}
                      </span>
                      <p>{detail.description}</p>
                    </div>
                  )}
                  <MarkdownPreview content={detail.body || detail.content} />
                </div>
              ) : (
                <div className="skill-editor-wrap">
                  {editError && <div className="alert alert-tight">{editError}</div>}
                  <div className="skill-file-tabs" role="tablist" aria-label={t('Skill files', 'Archivos de la skill')}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editActiveFile === SKILL_TAB}
                      className={`skill-file-tab${editActiveFile === SKILL_TAB ? ' is-active' : ''}`}
                      onClick={() => setEditActiveFile(SKILL_TAB)}
                    >
                      SKILL.md
                    </button>
                    {editFiles.map((file) => {
                      const tabKey = `file:${file.id}`;
                      const active = editActiveFile === tabKey;
                      return (
                        <span
                          key={file.id}
                          className={`skill-file-tab-wrap${active ? ' is-active' : ''}`}
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className="skill-file-tab-main mono"
                            onClick={() => setEditActiveFile(tabKey)}
                            title={file.path || undefined}
                          >
                            {file.path || t('(untitled)', '(sin nombre)')}
                          </button>
                          <button
                            type="button"
                            className="skill-file-tab-remove"
                            title={t('Remove file', 'Quitar archivo')}
                            aria-label={t('Remove file', 'Quitar archivo')}
                            onClick={() => removeEditFile(file.id)}
                          >
                            <Icon name="x" width={10} height={10} />
                          </button>
                        </span>
                      );
                    })}
                    <button
                      type="button"
                      className="skill-file-tab is-add"
                      onClick={addEditFile}
                    >
                      <Icon name="plus" width={11} height={11} />
                      <span>{t('Add file', 'Agregar archivo')}</span>
                    </button>
                  </div>
                  {activeDraft && (
                    <input
                      type="text"
                      className="skill-file-path-input mono"
                      value={activeDraft.path}
                      placeholder="references/commands.md"
                      onChange={(event) =>
                        updateEditFile(activeDraft.id, { path: event.target.value })
                      }
                      aria-label={t('File path', 'Ruta del archivo')}
                    />
                  )}
                  <textarea
                    className="skill-editor-textarea mono"
                    value={activeDraft ? activeDraft.content : editContent}
                    onChange={(event) => {
                      if (activeDraft) {
                        updateEditFile(activeDraft.id, { content: event.target.value });
                      } else {
                        setEditContent(event.target.value);
                      }
                    }}
                    onKeyDown={(event) =>
                      handleTextareaKeyDown(
                        event,
                        activeDraft ? activeDraft.content : editContent,
                        (next) => {
                          if (activeDraft) {
                            updateEditFile(activeDraft.id, { content: next });
                          } else {
                            setEditContent(next);
                          }
                        },
                      )
                    }
                    spellCheck={false}
                    aria-label={
                      activeDraft
                        ? `${activeDraft.path || t('File', 'Archivo')} content`
                        : t('SKILL.md content', 'Contenido de SKILL.md')
                    }
                  />
                </div>
              )}
            </div>

            {detail && drawerMode === 'edit' && (
              <footer className="drawer-foot skill-drawer-foot">
                <span className="skill-editor-status muted mono">
                  {(activeDraft ? activeDraft.content : editContent).split('\n').length}{' '}
                  {t('lines', 'líneas')}
                  {activeDraft ? ` · ${activeDraft.path || t('(untitled)', '(sin nombre)')}` : ''}
                  {isDirty ? ` · ${t('Unsaved changes', 'Cambios sin guardar')}` : ''}
                </span>
                <div className="skill-drawer-foot-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!isDirty || savingEdit}
                    onClick={() => {
                      setEditContent(detail.content);
                      setEditFiles(makeFileDrafts(detail.files));
                      setEditActiveFile(SKILL_TAB);
                      setEditSymlinks(initialSymlinksFor(detail));
                      setEditError(null);
                    }}
                  >
                    {t('Discard', 'Descartar')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!isDirty || savingEdit}
                    onClick={() => void saveEdit()}
                  >
                    <Icon name="save" width={12} height={12} />
                    <span>
                      {savingEdit
                        ? t('Saving…', 'Guardando…')
                        : t('Save SKILL.md', 'Guardar SKILL.md')}
                    </span>
                  </button>
                </div>
              </footer>
            )}
          </aside>
        </div>
      )}

      {/* Create Skill Modal */}
      {createOpen && (
        <div className="modal-backdrop" onMouseDown={() => !creating && onCloseCreate()}>
          <div
            className="move-dialog skill-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('New skill', 'Nueva skill')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('New skill', 'Nueva skill')}</strong>
                <span className="muted mono">{targetPreviewPath}</span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={onCloseCreate}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void handleCreate();
              }}
            >
              <div className="skill-name-grid">
                <label className="field">
                  <span>{t('Name *', 'Nombre *')}</span>
                  <input
                    type="text"
                    value={newName}
                    onChange={(event) => {
                      setNewName(event.target.value);
                      if (!slugTouched) setNewSlug(slugify(event.target.value));
                    }}
                    placeholder={t('pr-checklist', 'pr-checklist')}
                    required
                    autoFocus
                  />
                </label>

                <label className="field">
                  <span>{t('Folder slug', 'Carpeta (slug)')}</span>
                  <input
                    type="text"
                    className="mono"
                    value={slugTouched ? newSlug : effectiveSlug}
                    onChange={(event) => {
                      setSlugTouched(true);
                      setNewSlug(event.target.value);
                    }}
                    placeholder="pr-checklist"
                  />
                </label>
              </div>

              <label className="field">
                <span>{t('Description', 'Descripción')}</span>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder={t(
                    'Short summary telling agents when to trigger this skill.',
                    'Resumen breve para indicar a los agentes cuándo usar esta skill.',
                  )}
                />
              </label>

              <div className="skill-location-row">
                <label className="field skill-location-primary">
                  <span>{t('Primary directory', 'Directorio principal')}</span>
                  <select
                    value={newSource}
                    onChange={(event) => {
                      const next = event.target.value as SkillSource;
                      setNewSource(next);
                      setNewSymlinks((prev) => {
                        const updated = prev.filter((source) => source !== next);
                        if (next !== newSource && !updated.includes(newSource)) {
                          updated.push(newSource);
                        }
                        return updated;
                      });
                    }}
                  >
                    {roots.map((root) => (
                      <option key={root.source} value={root.source}>
                        {root.label} ({root.displayDir})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="field skill-location-links">
                  <span>{t('Also symlink into', 'Enlazar también en')}</span>
                  <div className="skill-symlink-chips">
                    {roots
                      .filter((root) => root.source !== newSource)
                      .map((root) => {
                        const active = newSymlinks.includes(root.source);
                        return (
                          <button
                            key={root.source}
                            type="button"
                            className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                            title={root.displayDir}
                            onClick={() =>
                              toggleSymlinkInList(newSymlinks, root.source, setNewSymlinks)
                            }
                          >
                            {active && <Icon name="check" width={10} height={10} />}
                            <span>{root.label}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>

              <label className="field">
                <span>{t('Instructions (Markdown)', 'Instrucciones (Markdown)')}</span>
                <textarea
                  className="service-notes-input mono skill-create-textarea"
                  rows={10}
                  value={newContent}
                  onChange={(event) => setNewContent(event.target.value)}
                  onKeyDown={(event) =>
                    handleTextareaKeyDown(event, newContent, setNewContent)
                  }
                  spellCheck={false}
                />
              </label>

              <div className="skill-extra-files-block">
                <div className="skill-extra-files-head">
                  <span>{t('Additional files', 'Archivos adicionales')}</span>
                  <div className="skill-extra-files-actions">
                    <input
                      ref={(node) => {
                        createFolderInputRef.current = node;
                        if (node) node.setAttribute('webkitdirectory', '');
                      }}
                      type="file"
                      multiple
                      hidden
                      onChange={(event) => void handleImportFolder(event)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => createFolderInputRef.current?.click()}
                    >
                      <Icon name="folder" width={12} height={12} />
                      <span>{t('Import folder', 'Importar carpeta')}</span>
                    </button>
                    <button type="button" className="btn btn-sm" onClick={addNewFile}>
                      <Icon name="plus" width={12} height={12} />
                      <span>{t('Add file', 'Agregar archivo')}</span>
                    </button>
                  </div>
                </div>
                {newFiles.length === 0 ? (
                  <span className="skill-extra-files-hint muted">
                    {t(
                      'Add extra files like references/commands.md, or import an existing skill folder (SKILL.md + references).',
                      'Agrega archivos extra como references/commands.md, o importa una carpeta de skill existente (SKILL.md + references).',
                    )}
                  </span>
                ) : (
                  <div className="skill-extra-files-list">
                    {newFiles.map((file) => (
                      <div key={file.id} className="skill-extra-file">
                        <div className="skill-extra-file-head">
                          <input
                            type="text"
                            className="skill-file-path-input mono"
                            value={file.path}
                            placeholder="references/commands.md"
                            onChange={(event) =>
                              updateNewFile(file.id, { path: event.target.value })
                            }
                            aria-label={t('File path', 'Ruta del archivo')}
                          />
                          <button
                            type="button"
                            className="auto-icon-btn is-danger"
                            title={t('Remove file', 'Quitar archivo')}
                            aria-label={t('Remove file', 'Quitar archivo')}
                            onClick={() => removeNewFile(file.id)}
                          >
                            <Icon name="trash" width={13} height={13} />
                          </button>
                        </div>
                        <textarea
                          className="service-notes-input mono skill-extra-file-textarea"
                          rows={5}
                          value={file.content}
                          onChange={(event) =>
                            updateNewFile(file.id, { content: event.target.value })
                          }
                          onKeyDown={(event) =>
                            handleTextareaKeyDown(event, file.content, (next) =>
                              updateNewFile(file.id, { content: next }),
                            )
                          }
                          spellCheck={false}
                          aria-label={`${file.path || t('File', 'Archivo')} content`}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {createError && <div className="alert alert-tight">{createError}</div>}

              <div className="move-dialog-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={onCloseCreate}
                  disabled={creating}
                >
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={creating || !newName.trim()}
                >
                  {creating
                    ? t('Creating…', 'Creando…')
                    : t('Create skill', 'Crear skill')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Skill Modal */}
      {importOpen && (
        <div className="modal-backdrop" onMouseDown={() => !importing && onCloseImport()}>
          <div
            className="move-dialog skill-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('Import skill', 'Importar skill')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('Import skill', 'Importar skill')}</strong>
                <span className="muted">
                  {t(
                    'Install an existing skill folder with its SKILL.md and extra files.',
                    'Instala una carpeta de skill existente con su SKILL.md y archivos extra.',
                  )}
                </span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={onCloseImport}
                disabled={importing}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void handleImportSubmit();
              }}
            >
              <div className="field">
                <span>{t('Local folder path', 'Ruta local de la carpeta')}</span>
                <div className="skill-path-row">
                  <input
                    type="text"
                    className="mono"
                    value={importPath}
                    onChange={(event) => setImportPath(event.target.value)}
                    placeholder="~/Dev/xj/cli/skills/xj-cli"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={importing}
                    onClick={() => {
                      if (browseOpen) setBrowseOpen(false);
                      else openBrowse();
                    }}
                  >
                    <Icon name="folder" width={12} height={12} />
                    <span>
                      {browseOpen
                        ? t('Hide browser', 'Ocultar explorador')
                        : t('Browse', 'Explorar')}
                    </span>
                  </button>
                </div>
                {browseOpen && (
                  <div className="skill-dir-browser">
                    <div className="skill-dir-browser-head">
                      <span
                        className="skill-dir-current mono"
                        title={browseData?.path ?? importPath.trim()}
                      >
                        {browseData?.displayPath ?? (importPath.trim() || '~')}
                      </span>
                      <div className="skill-dir-browser-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={browseLoading || !browseData?.parent}
                          onClick={() => browseData?.parent && void loadBrowse(browseData.parent)}
                          title={t('Parent folder', 'Carpeta superior')}
                        >
                          <Icon name="chevron-up" width={11} height={11} />
                          <span>{t('Up', 'Subir')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={browseLoading}
                          onClick={() => void loadBrowse('~')}
                          title="~"
                        >
                          <Icon name="home" width={11} height={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={!browseData || browseLoading}
                          onClick={selectBrowsedFolder}
                        >
                          {t('Use this folder', 'Usar esta carpeta')}
                        </button>
                      </div>
                    </div>
                    {browseData?.hasSkillMd && (
                      <div className="skill-dir-has-skill">
                        <Icon name="check-circle" width={11} height={11} />
                        <span>
                          {t(
                            'This folder contains SKILL.md',
                            'Esta carpeta contiene SKILL.md',
                          )}
                        </span>
                      </div>
                    )}
                    {browseError && <div className="alert alert-tight">{browseError}</div>}
                    {browseLoading ? (
                      <div className="skill-dir-empty muted">
                        {t('Loading folders…', 'Cargando carpetas…')}
                      </div>
                    ) : browseData && browseData.entries.length === 0 ? (
                      <div className="skill-dir-empty muted">
                        {t('No subfolders', 'Sin subcarpetas')}
                      </div>
                    ) : browseData ? (
                      <div className="skill-dir-list">
                        {browseData.entries.map((entry) => (
                          <button
                            key={entry.path}
                            type="button"
                            className={`skill-dir-entry${entry.hasSkillMd ? ' has-skill' : ''}`}
                            onClick={() => void loadBrowse(entry.path)}
                            title={entry.path}
                          >
                            <Icon name="folder" width={13} height={13} />
                            <span className="skill-dir-name">{entry.name}</span>
                            {entry.hasSkillMd && (
                              <span className="skill-dir-badge mono">SKILL.md</span>
                            )}
                            <Icon name="chevron-right" width={11} height={11} />
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              <label className="field">
                <span>{t('Folder slug', 'Carpeta (slug)')}</span>
                <input
                  type="text"
                  className="mono"
                  value={importSlug}
                  onChange={(event) => setImportSlug(event.target.value)}
                  placeholder={t(
                    'auto (from SKILL.md name or source folder)',
                    'auto (nombre de SKILL.md o carpeta origen)',
                  )}
                />
              </label>

              <label className="skill-import-link-check">
                <input
                  type="checkbox"
                  checked={importLink}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setImportLink(checked);
                    setImportError(null);
                    if (checked) {
                      setImportSymlinks(roots.map((root) => root.source));
                    } else {
                      setImportSymlinks(
                        roots
                          .map((root) => root.source)
                          .filter((source) => source !== importSource),
                      );
                    }
                  }}
                />
                <span>
                  <strong>
                    {t('Do not move or copy the folder', 'No mover ni copiar la carpeta')}
                  </strong>
                  {' — '}
                  {t(
                    'create symlinks only (no primary directory).',
                    'crear solo symlinks (sin directorio principal).',
                  )}
                </span>
              </label>

              {importLink ? (
                <div className="field skill-location-links">
                  <span>{t('Install symlinks in', 'Instalar symlinks en')}</span>
                  <div className="skill-symlink-chips">
                    {roots.map((root) => {
                      const active = importSymlinks.includes(root.source);
                      return (
                        <button
                          key={root.source}
                          type="button"
                          className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                          title={root.displayDir}
                          onClick={() =>
                            toggleSymlinkInList(importSymlinks, root.source, setImportSymlinks)
                          }
                        >
                          {active && <Icon name="check" width={10} height={10} />}
                          <span>{root.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="skill-import-summary muted">
                    {t(
                      'The original folder stays where it is; symlinks are created in the selected directories. Deleting the skill only removes the symlinks.',
                      'La carpeta original queda en su lugar; se crean symlinks en los directorios seleccionados. Eliminar la skill solo quita los symlinks.',
                    )}
                  </span>
                </div>
              ) : (
                <div className="skill-location-row">
                  <label className="field skill-location-primary">
                    <span>{t('Primary directory', 'Directorio principal')}</span>
                    <select
                      value={importSource}
                      onChange={(event) => {
                        const next = event.target.value as SkillSource;
                        setImportSource(next);
                        setImportSymlinks((prev) => {
                          const updated = prev.filter((source) => source !== next);
                          if (next !== importSource && !updated.includes(importSource)) {
                            updated.push(importSource);
                          }
                          return updated;
                        });
                      }}
                    >
                      {roots.map((root) => (
                        <option key={root.source} value={root.source}>
                          {root.label} ({root.displayDir})
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="field skill-location-links">
                    <span>{t('Also symlink into', 'Enlazar también en')}</span>
                    <div className="skill-symlink-chips">
                      {roots
                        .filter((root) => root.source !== importSource)
                        .map((root) => {
                          const active = importSymlinks.includes(root.source);
                          return (
                            <button
                              key={root.source}
                              type="button"
                              className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                              title={root.displayDir}
                              onClick={() =>
                                toggleSymlinkInList(importSymlinks, root.source, setImportSymlinks)
                              }
                            >
                              {active && <Icon name="check" width={10} height={10} />}
                              <span>{root.label}</span>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                </div>
              )}

              {importError && <div className="alert alert-tight">{importError}</div>}

              <div className="move-dialog-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={onCloseImport}
                  disabled={importing}
                >
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={
                    importing ||
                    !importPath.trim() ||
                    (importLink && importSymlinks.length === 0)
                  }
                >
                  {importing
                    ? t('Importing…', 'Importando…')
                    : t('Import skill', 'Importar skill')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
