import { onAuthStateChanged, reload, signOut, type User } from 'firebase/auth';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Box,
  CloudUpload,
  Compass,
  FileText,
  Home,
  LayoutGrid,
  Loader2,
  LogOut,
  Mic,
  PenLine,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  Wrench,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { AdminDashboardPanel } from './components/office/AdminDashboardPanel';
import { AuthLobbyOverlay } from './components/office/AuthLobbyOverlay';
import { DepartmentAnalysisPanel } from './components/office/DepartmentAnalysisPanel';
import { DepartmentImprovementPanel } from './components/office/DepartmentImprovementPanel';
import { DepartmentUploadPanel } from './components/office/DepartmentUploadPanel';
import { IntelligenceSuitePanel } from './components/office/IntelligenceSuitePanel';
import { MediaLiveStudioPanel } from './components/office/MediaLiveStudioPanel';
import { OfficeScene3D } from './components/three/OfficeScene3D';
import { auth } from './lib/firebase';
import {
  ensureOfficeUserProfile,
  fetchDocumentMistakes,
  fetchUserDocuments,
  formatBytes,
} from './lib/officeApi';
import { CodeAnalyzerPage } from './pages/CodeAnalyzerPage';
import { WriteStudioPage } from './pages/WriteStudioPage';
import type {
  DocumentMistakeRecord,
  OfficeDocumentRecord,
  OfficeRoomId,
  OfficeUserProfile,
} from './types';

interface NavRoomDef {
  id: OfficeRoomId;
  label: string;
  short: string;
  description: string;
}

const CORE_ROOMS: NavRoomDef[] = [
  {
    id: 'corridor',
    label: 'HQ Corridor',
    short: 'Corridor',
    description: 'Central glass executive lobby & department directory',
  },
  {
    id: 'upload',
    label: 'Dept 01: Upload',
    short: 'Upload',
    description: 'Ingest PDF, DOCX, XLSX, TXT & scanned documents',
  },
  {
    id: 'analysis',
    label: 'Dept 02: Analyze',
    short: 'Analyze',
    description: 'Visual sentence markup, red circles & simple explanations',
  },
  {
    id: 'improvement',
    label: 'Dept 03: Improve',
    short: 'Improve',
    description: '4 enhancement modes, side-by-side diffs & DOCX export',
  },
  {
    id: 'write',
    label: 'Writing Studio',
    short: 'Studio',
    description: 'Distraction-free editor with readability & AI flow',
  },
  {
    id: 'code',
    label: 'Code Wing',
    short: 'Code ZIP',
    description: 'Upload .zip codebases for fast AI step-by-step refactoring',
  },
  {
    id: 'intelligence',
    label: 'AI Command',
    short: 'AI Suite',
    description: 'Chatbot, Deep Research, Semantic Search, Decision Scorer & Postgres Vault',
  },
  {
    id: 'media',
    label: 'Live Studio',
    short: 'Live Media',
    description: 'Live Voice, Translation, Audio Transcription, Omni Video & Editable SVG Layers',
  },
];

export default function App() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [profile, setProfile] = useState<OfficeUserProfile | null>(null);
  const [profileError, setProfileError] = useState('');

  const [activeRoom, setActiveRoom] = useState<OfficeRoomId>('lobby');
  const [explore3D, setExplore3D] = useState(false);
  const [zenStudioMode, setZenStudioMode] = useState(false);

  const [documents, setDocuments] = useState<OfficeDocumentRecord[]>([]);
  const [activeDocId, setActiveDocId] = useState('');
  const [mistakes, setMistakes] = useState<DocumentMistakeRecord[]>([]);
  const [loadingMistakes, setLoadingMistakes] = useState(false);
  const [studioLinkedDoc, setStudioLinkedDoc] = useState<OfficeDocumentRecord | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setProfileError('');

      if (!user || !user.emailVerified) {
        setProfile(null);
        setDocuments([]);
        setActiveDocId('');
        setMistakes([]);
        setActiveRoom('lobby');
        setExplore3D(false);
        setAuthChecking(false);
        return;
      }

      try {
        const prof = await ensureOfficeUserProfile(user);
        setProfile(prof);
        setActiveRoom((prev) => (prev === 'lobby' ? 'corridor' : prev));
        const userDocs = await fetchUserDocuments(user.uid);
        setDocuments(userDocs);
        if (userDocs.length > 0) {
          setActiveDocId((prev) => prev || userDocs[0].id);
        }
      } catch (err) {
        setProfileError(
          err instanceof Error ? err.message : 'Could not initialize your corporate profile.',
        );
      } finally {
        setAuthChecking(false);
      }
    });

    return () => unsub();
  }, []);

  async function handleVerifiedRefresh() {
    if (!auth.currentUser) return;
    await reload(auth.currentUser);
    const updated = auth.currentUser;
    setAuthUser(updated);
    if (updated?.emailVerified) {
      const prof = await ensureOfficeUserProfile(updated);
      setProfile(prof);
      setActiveRoom('corridor');
      const userDocs = await fetchUserDocuments(updated.uid);
      setDocuments(userDocs);
      if (userDocs[0]) setActiveDocId(userDocs[0].id);
    }
  }

  useEffect(() => {
    if (!activeDocId || !authUser?.emailVerified) {
      setMistakes([]);
      return;
    }
    let cancelled = false;
    setLoadingMistakes(true);
    fetchDocumentMistakes(activeDocId)
      .then((list) => {
        if (!cancelled) setMistakes(list);
      })
      .catch(() => {
        if (!cancelled) setMistakes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMistakes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDocId, authUser?.emailVerified]);

  const enteredOffice = Boolean(
    authUser && authUser.emailVerified && profile && profile.status === 'active',
  );

  const activeDocument = useMemo(
    () => documents.find((d) => d.id === activeDocId) || documents[0] || null,
    [documents, activeDocId],
  );

  const availableRooms = useMemo(() => {
    if (profile?.role === 'admin') {
      return [
        ...CORE_ROOMS,
        {
          id: 'admin' as OfficeRoomId,
          label: 'Admin Suite',
          short: 'Admin',
          description: 'Manage users, document storage, and system audit logs',
        },
      ];
    }
    return CORE_ROOMS;
  }, [profile?.role]);

  function enterRoom(room: OfficeRoomId) {
    if (!enteredOffice) return;
    if (room === 'admin' && profile?.role !== 'admin') return;
    setActiveRoom(room);
    setExplore3D(false);
    setZenStudioMode(false);
  }

  function handleDocumentSaved(doc: OfficeDocumentRecord) {
    setDocuments((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)]);
    setActiveDocId(doc.id);
  }

  function handleDocumentDeleted(docId: string) {
    setDocuments((prev) => {
      const next = prev.filter((d) => d.id !== docId);
      if (activeDocId === docId) {
        setActiveDocId(next[0]?.id || '');
      }
      return next;
    });
  }

  async function handleSignOut() {
    setZenStudioMode(false);
    setExplore3D(false);
    await signOut(auth);
  }

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#07142b] text-[#f8f5ee]">
      {/* Persistent Full-Viewport 3D Corporate Headquarters */}
      <div className="fixed inset-0 z-0">
        <OfficeScene3D
          activeRoom={enteredOffice ? activeRoom : 'lobby'}
          enteredOffice={enteredOffice}
          onSelectRoom={(room) => {
            if (!enteredOffice) return;
            if (room === 'admin' && profile?.role !== 'admin') return;
            setActiveRoom(room);
            setExplore3D(false);
          }}
        />
      </div>

      {/* Subtle ambient legibility vignette letting the illuminated marble corridor shine through */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] bg-gradient-to-b from-[#07142b]/35 via-transparent to-[#07142b]/70"
      />

      {/* Initial Auth Loading State */}
      {authChecking ? (
        <div className="relative z-20 flex min-h-screen items-center justify-center p-6">
          <div className="obsidian-surface flex items-center gap-3 rounded-2xl px-6 py-4">
            <Loader2 className="h-5 w-5 animate-spin text-[#fbd47c]" />
            <span className="text-[13.5px] font-medium text-[#fffaf0]">
              Initializing corporate reception…
            </span>
          </div>
        </div>
      ) : !authUser || !authUser.emailVerified ? (
        <AuthLobbyOverlay
          unverifiedUser={authUser && !authUser.emailVerified ? authUser : null}
          onVerifiedRefresh={handleVerifiedRefresh}
        />
      ) : profile?.status === 'suspended' ? (
        <div className="relative z-20 flex min-h-screen items-center justify-center p-6">
          <div className="obsidian-surface max-w-md rounded-3xl p-7 text-center">
            <ShieldAlert className="mx-auto h-10 w-10 text-rose-400" />
            <h1 className="mt-3 font-editorial text-xl font-semibold text-[#fffaf0]">
              Corporate Access Suspended
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[#d4dce9]">
              Your account ({profile.email}) is currently suspended by the organization
              administrator. Contact your admin to reactivate office entry.
            </p>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-[#f5c768]/35 bg-[#0b1d3e] px-4 py-2.5 text-[13px] font-medium text-[#fffaf0] hover:border-[#f5c768]"
            >
              <LogOut className="h-4 w-4 text-[#fbd47c]" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      ) : !profile ? (
        <div className="relative z-20 flex min-h-screen items-center justify-center p-6">
          <div className="obsidian-surface max-w-md rounded-3xl p-7 text-center">
            {profileError ? (
              <>
                <ShieldAlert className="mx-auto h-9 w-9 text-rose-400" />
                <p className="mt-3 text-[13.5px] text-rose-200">{profileError}</p>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="gold-cta-btn mt-4 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
                >
                  Return to Reception
                </button>
              </>
            ) : (
              <div className="flex items-center justify-center gap-3">
                <Loader2 className="h-5 w-5 animate-spin text-[#fbd47c]" />
                <span className="text-[13.5px] text-[#fffaf0]">Opening executive glass doors…</span>
              </div>
            )}
          </div>
        </div>
      ) : zenStudioMode && activeRoom === 'write' ? (
        <div className="relative z-30 min-h-screen">
          <WriteStudioPage
            userId={profile.uid}
            zenMode={true}
            onToggleZen={setZenStudioMode}
            initialDoc={studioLinkedDoc}
            onAnalyzedIntoOffice={(doc) => {
              handleDocumentSaved(doc);
              setActiveRoom('analysis');
            }}
          />
        </div>
      ) : (
        <div className="relative z-10 flex min-h-screen flex-col">
          {/* Persistent Ivory-Pearl & Champagne-Gold Top Navigation Bar */}
          <header className="sticky top-0 z-30 px-3 pt-3 sm:px-6">
            <div className="ivory-nav-bar mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 rounded-[24px] px-3.5 py-2">
              {/* Brand */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => enterRoom('corridor')}
                  className="flex items-center gap-2.5 text-left"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-[#f8cb64] via-[#d79428] to-[#9b6110] text-[#fffaf0] shadow-[0_6px_16px_-4px_rgba(196,136,36,0.65)]">
                    <FileText className="h-4.5 w-4.5" />
                  </span>
                  <div className="hidden sm:block">
                    <p className="font-heading text-[13.5px] font-bold tracking-tight text-[#111c33] whitespace-nowrap">
                      DocuMind Corporate HQ
                    </p>
                    <p className="font-editorial text-[11px] italic text-[#9b6616] whitespace-nowrap">
                      Document Intelligence Wing
                    </p>
                  </div>
                </button>
              </div>

              {/* Department Room Navigation Pills */}
              <nav
                aria-label="Corporate Office Departments"
                className="flex max-w-full items-center gap-1.5 overflow-x-auto py-0.5"
              >
                {availableRooms.map((room) => {
                  const isActive = activeRoom === room.id && !explore3D;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => enterRoom(room.id)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-all ${
                        isActive
                          ? 'gold-cta-btn font-semibold text-[#181004]'
                          : 'border border-[#e3dbcd] bg-white/85 text-[#1b2944] hover:border-[#dfb052] hover:bg-white'
                      }`}
                    >
                      {room.id === 'corridor' && <Home className="h-3.5 w-3.5" />}
                      <span className="hidden xl:inline">{room.label}</span>
                      <span className="xl:hidden">{room.short}</span>
                    </button>
                  );
                })}
              </nav>

              {/* Right Controls */}
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="hidden h-5 w-px bg-[#dcd3c4] lg:inline-block" />

                <button
                  type="button"
                  onClick={() => setExplore3D((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    explore3D
                      ? 'gold-cta-btn border-[#d89b32] font-semibold text-[#181004]'
                      : 'border-[#dfd6c5] bg-white/85 text-[#1b2944] hover:border-[#dfb052]'
                  }`}
                >
                  <Box className="h-3.5 w-3.5 text-[#c7851c]" />
                  <span className="hidden md:inline">
                    {explore3D ? 'Show Workspace' : '3D Office View'}
                  </span>
                </button>

                <div className="hidden items-center gap-1.5 rounded-full border border-[#dfd6c5] bg-white/85 px-3 py-1.5 lg:flex">
                  {profile.role === 'admin' ? (
                    <ShieldCheck className="h-3.5 w-3.5 text-[#c7851c]" />
                  ) : (
                    <UserIcon className="h-3.5 w-3.5 text-[#c7851c]" />
                  )}
                  <span className="max-w-[136px] truncate text-[12px] font-semibold text-[#111c33]">
                    {profile.displayName}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#dfb052]/65 bg-white/85 px-3 py-1.5 text-[12px] font-medium text-[#1b2944] hover:border-rose-400 hover:bg-rose-50 hover:text-rose-700 whitespace-nowrap shrink-0"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#c7851c]" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            </div>
          </header>

          {/* Main Workspace Area */}
          {explore3D ? (
            <div className="pointer-events-none flex flex-1 flex-col justify-end p-5">
              <div className="pointer-events-auto obsidian-surface mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5">
                <div className="flex items-center gap-2.5 text-[12.5px] text-[#f5efe3]">
                  <Compass className="h-4 w-4 text-[#fbd47c]" />
                  <span>
                    Drag to orbit · Scroll to zoom · Click any glowing 3D office glass pod to
                    enter that department.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setExplore3D(false)}
                  className="gold-cta-btn rounded-xl px-3.5 py-1.5 text-[12px] font-semibold"
                >
                  Open Panel
                </button>
              </div>
            </div>
          ) : activeRoom === 'corridor' ? (
            <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between px-4 py-5 sm:px-6">
              {/* Top Left Smoked-Sapphire & Gold Hero Directory Card leaving center/right 3D corridor clear */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="obsidian-surface flex max-w-[610px] items-center gap-5 rounded-[22px] p-5 sm:p-6"
              >
                {/* Left Holographic Glowing Document Icon SVG */}
                <div className="hidden shrink-0 sm:block" aria-hidden="true">
                  <svg width="112" height="120" viewBox="0 0 112 120" fill="none">
                    <defs>
                      <radialGradient id="docAura" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#f8cb64" stopOpacity="0.45" />
                        <stop offset="100%" stopColor="#f8cb64" stopOpacity="0" />
                      </radialGradient>
                      <linearGradient id="docSheet" x1="28" y1="18" x2="84" y2="96" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#fde69b" stopOpacity="0.55" />
                        <stop offset="100%" stopColor="#d99224" stopOpacity="0.18" />
                      </linearGradient>
                    </defs>
                    <circle cx="56" cy="60" r="52" fill="url(#docAura)" />
                    <ellipse cx="56" cy="72" rx="44" ry="15" stroke="#fbd47c" strokeOpacity="0.65" strokeWidth="1.4" transform="rotate(-14 56 72)" />
                    <ellipse cx="56" cy="70" rx="40" ry="13" stroke="#fff2c6" strokeOpacity="0.4" strokeWidth="1" transform="rotate(11 56 70)" />
                    <path d="M35 22C35 19.8 36.8 18 39 18H63L77 32V92C77 94.2 75.2 96 73 96H39C36.8 96 35 94.2 35 92V22Z" fill="url(#docSheet)" stroke="#fbd47c" strokeWidth="1.6" />
                    <path d="M63 18V32H77" stroke="#fbd47c" strokeWidth="1.5" />
                    <line x1="44" y1="45" x2="68" y2="45" stroke="#fff4d2" strokeWidth="2" strokeLinecap="round" />
                    <line x1="44" y1="54" x2="68" y2="54" stroke="#fbd47c" strokeWidth="1.8" strokeLinecap="round" />
                    <line x1="44" y1="63" x2="64" y2="63" stroke="#fff4d2" strokeWidth="1.8" strokeLinecap="round" />
                    <line x1="44" y1="72" x2="60" y2="72" stroke="#fbd47c" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#f5c768]/45 bg-[#09162d]/85 px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#fbd47c]">
                    <Sparkles className="h-3 w-3" />
                    <span>Executive Floor Directory</span>
                  </div>

                  <h1 className="mt-2.5 font-editorial text-2xl font-semibold leading-[1.2] tracking-tight text-[#fffaf0] sm:text-[26px]">
                    Welcome to the Corporate Intelligence Corridor,{' '}
                    <span className="text-[#fbd47c]">{profile.displayName}</span>
                  </h1>

                  <p className="mt-2 font-editorial italic text-[13.5px] leading-relaxed text-[#e3ddd0]">
                    Select a jewel-toned glass department suite below — or click any glowing room
                    inside the 3D hallway behind this console.
                  </p>

                  {activeDocument && (
                    <div className="mt-3.5 rounded-xl border border-[#f5c768]/35 bg-[#081327]/90 px-3.5 py-2.5 text-[12px]">
                      <div className="flex items-center gap-2">
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#f5c768]/20 text-[#fbd47c]">
                          <Zap className="h-3 w-3" />
                        </span>
                        <span className="truncate text-[#e8e2d5]">
                          Active file:{' '}
                          <strong className="font-semibold text-[#fffaf0]">
                            {activeDocument.fileName}
                          </strong>{' '}
                          · {activeDocument.mistakeCount} flagged findings ·{' '}
                          {formatBytes(activeDocument.sizeBytes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => enterRoom('analysis')}
                        className="mt-1.5 inline-flex items-center gap-1 font-semibold text-[#fbd47c] hover:underline"
                      >
                        <span>Inspect Mistakes</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>

              {/* Lower Docked Three Jewel-Toned Department Cards + Bonus Wings */}
              <div className="mt-8 space-y-3.5">
                <div className="grid gap-4 md:grid-cols-3">
                  {/* ROOM 01: Emerald Teal Upload Card */}
                  <button
                    type="button"
                    onClick={() => enterRoom('upload')}
                    className="jewel-card-teal group relative overflow-hidden rounded-[20px] p-5 text-left transition-transform hover:-translate-y-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#10b981] text-[#fffaf0] shadow-[0_6px_18px_-4px_rgba(16,185,129,0.65)]">
                        <CloudUpload className="h-5 w-5" />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#d5efe8]">
                        Room 01
                      </span>
                    </div>

                    <div className="relative z-10 pr-20">
                      <h2 className="mt-4 font-heading text-[16.5px] font-bold text-[#fffaf0]">
                        Document Upload Department
                      </h2>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#ccebe3]">
                        Drag &amp; drop PDF, Word, Excel, or Text documents. Securely extract text,
                        cells, and OCR scans into your private corporate vault.
                      </p>
                      <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#5eead4]/50 bg-[#0d9488] px-3.5 py-1.5 text-[12px] font-semibold text-[#fffaf0]">
                        <span>Enter Upload Suite</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>

                    {/* Holographic Document Stack Visual */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 bottom-3 h-24 w-24 opacity-90"
                      viewBox="0 0 96 96"
                      fill="none"
                    >
                      <ellipse cx="48" cy="68" rx="34" ry="11" stroke="#fbd47c" strokeOpacity="0.6" strokeWidth="1.2" transform="rotate(-10 48 68)" />
                      <rect x="34" y="16" width="34" height="46" rx="4" fill="#5eead4" fillOpacity="0.16" stroke="#99f6e4" strokeOpacity="0.65" />
                      <rect x="26" y="24" width="34" height="46" rx="4" fill="#14b8a6" fillOpacity="0.24" stroke="#5eead4" />
                      <line x1="33" y1="36" x2="52" y2="36" stroke="#ccfbf1" strokeWidth="1.8" strokeLinecap="round" />
                      <line x1="33" y1="44" x2="52" y2="44" stroke="#99f6e4" strokeWidth="1.6" strokeLinecap="round" />
                      <line x1="33" y1="52" x2="47" y2="52" stroke="#ccfbf1" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  </button>

                  {/* ROOM 02: Deep Crimson Burgundy AI Analysis Card */}
                  <button
                    type="button"
                    onClick={() => enterRoom('analysis')}
                    className="jewel-card-ruby group relative overflow-hidden rounded-[20px] p-5 text-left transition-transform hover:-translate-y-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e11d48] text-[#fffaf0] shadow-[0_6px_18px_-4px_rgba(225,29,72,0.65)]">
                        <BarChart3 className="h-5 w-5" />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#f9d7e0]">
                        Room 02
                      </span>
                    </div>

                    <div className="relative z-10 pr-20">
                      <h2 className="mt-4 font-heading text-[16.5px] font-bold text-[#fffaf0]">
                        AI Document Analysis Department
                      </h2>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#f5cbd7]">
                        Inspect original text with red circles, spelling underlines, sentence
                        highlights, and click-to-read simple-English explanations.
                      </p>
                      <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#fda4af]/50 bg-[#be123c] px-3.5 py-1.5 text-[12px] font-semibold text-[#fffaf0]">
                        <span>Enter Analysis Room</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>

                    {/* Holographic Neural Brain Visual */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 bottom-3 h-24 w-24 opacity-90"
                      viewBox="0 0 96 96"
                      fill="none"
                    >
                      <ellipse cx="48" cy="68" rx="34" ry="11" stroke="#fbd47c" strokeOpacity="0.6" strokeWidth="1.2" transform="rotate(-10 48 68)" />
                      <path
                        d="M35 55C27 54 23 47 25 39C26 32 31 28 37 28C39 22 46 20 52 22C57 19 66 22 68 30C74 32 76 41 72 48C74 54 68 61 60 60C57 64 49 64 45 60C41 62 36 59 35 55Z"
                        fill="#fb7185"
                        fillOpacity="0.22"
                        stroke="#fda4af"
                        strokeWidth="1.5"
                      />
                      <path d="M48 24V58M34 38C40 38 43 43 48 43M63 36C57 36 53 41 48 41M37 49C42 49 45 52 48 52" stroke="#ffe4e6" strokeOpacity="0.7" strokeWidth="1.3" strokeLinecap="round" />
                    </svg>
                  </button>

                  {/* ROOM 03: Royal Cobalt Improvement Card */}
                  <button
                    type="button"
                    onClick={() => enterRoom('improvement')}
                    className="jewel-card-cobalt group relative overflow-hidden rounded-[20px] p-5 text-left transition-transform hover:-translate-y-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#2563eb] text-[#fffaf0] shadow-[0_6px_18px_-4px_rgba(37,99,235,0.65)]">
                        <Wrench className="h-5 w-5" />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#dbeafe]">
                        Room 03
                      </span>
                    </div>

                    <div className="relative z-10 pr-20">
                      <h2 className="mt-4 font-heading text-[16.5px] font-bold text-[#fffaf0]">
                        Document Improvement Department
                      </h2>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#cbdcf9]">
                        Choose Basic, Professional, Advanced, or Complete Enhancement. Compare Before
                        &amp; After, approve/edit sentences, and export DOCX.
                      </p>
                      <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#93c5fd]/50 bg-[#1d4ed8] px-3.5 py-1.5 text-[12px] font-semibold text-[#fffaf0]">
                        <span>Enter Conversion Studio</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>

                    {/* Holographic Document & Golden Stylus Visual */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 bottom-3 h-24 w-24 opacity-95"
                      viewBox="0 0 96 96"
                      fill="none"
                    >
                      <ellipse cx="48" cy="70" rx="34" ry="10" stroke="#fbd47c" strokeOpacity="0.6" strokeWidth="1.2" transform="rotate(-10 48 70)" />
                      <path d="M27 22H52L63 33V68H27V22Z" fill="#60a5fa" fillOpacity="0.2" stroke="#93c5fd" strokeWidth="1.5" />
                      <line x1="34" y1="38" x2="54" y2="38" stroke="#dbeafe" strokeWidth="1.7" strokeLinecap="round" />
                      <line x1="34" y1="47" x2="54" y2="47" stroke="#93c5fd" strokeWidth="1.6" strokeLinecap="round" />
                      <line x1="34" y1="56" x2="48" y2="56" stroke="#dbeafe" strokeWidth="1.6" strokeLinecap="round" />
                      <path d="M51 64L74 34L80 39L57 69L49 71L51 64Z" fill="#f8cb64" stroke="#fff4d2" strokeWidth="1.3" />
                    </svg>
                  </button>
                </div>

                {/* Bonus Wings + Executive Admin Capsule Pills */}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStudioLinkedDoc(activeDocument);
                      enterRoom('write');
                    }}
                    className="wing-pill-dark inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#fffaf0] transition-colors hover:border-[#fbd47c]"
                  >
                    <PenLine className="h-4 w-4 text-[#fbd47c]" />
                    <span>Writing Studio (Drafts &amp; Readability)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => enterRoom('code')}
                    className="wing-pill-dark inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#fffaf0] transition-colors hover:border-[#fbd47c]"
                  >
                    <Box className="h-4 w-4 text-[#fbd47c]" />
                    <span>Code Wing (ZIP Refactor Analyzer)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => enterRoom('intelligence')}
                    className="wing-pill-dark inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#fffaf0] transition-colors hover:border-[#fbd47c]"
                  >
                    <Bot className="h-4 w-4 text-[#fbd47c]" />
                    <span>AI Command &amp; PostgreSQL (Chat, Research, Search, Decide)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => enterRoom('media')}
                    className="wing-pill-dark inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#fffaf0] transition-colors hover:border-[#fbd47c]"
                  >
                    <Mic className="h-4 w-4 text-[#fbd47c]" />
                    <span>Live Voice, Translation, Video &amp; Editable Layers</span>
                  </button>

                  {profile.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => enterRoom('admin')}
                      className="wing-pill-dark inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#fbd47c] transition-colors hover:border-[#fde68a]"
                    >
                      <ShieldCheck className="h-4 w-4 text-[#fbd47c]" />
                      <span>Executive Admin Dashboard</span>
                    </button>
                  )}
                </div>
              </div>
            </main>
          ) : (
            <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
              <motion.div
                key={activeRoom}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => enterRoom('corridor')}
                    className="wing-pill-dark inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[#fffaf0] hover:border-[#fbd47c]"
                  >
                    <LayoutGrid className="h-3.5 w-3.5 text-[#fbd47c]" />
                    <span>Back to HQ Corridor</span>
                  </button>

                  {activeDocument && (activeRoom === 'analysis' || activeRoom === 'improvement') && (
                    <span className="wing-pill-dark rounded-full px-3.5 py-1.5 text-[12px] text-[#e7e1d4]">
                      Inspecting: <strong className="text-[#fffaf0]">{activeDocument.fileName}</strong>
                    </span>
                  )}
                </div>

                {activeRoom === 'upload' && (
                  <DepartmentUploadPanel
                    documents={documents}
                    activeDocId={activeDocument?.id || ''}
                    onSelectDocument={setActiveDocId}
                    onDocumentSaved={handleDocumentSaved}
                    onDocumentDeleted={handleDocumentDeleted}
                    onEnterAnalysis={() => enterRoom('analysis')}
                  />
                )}

                {activeRoom === 'analysis' && (
                  <DepartmentAnalysisPanel
                    documents={documents}
                    activeDocument={activeDocument}
                    mistakes={mistakes}
                    loadingMistakes={loadingMistakes}
                    onSelectDocument={setActiveDocId}
                    onGoToUpload={() => enterRoom('upload')}
                    onGoToImprovement={() => enterRoom('improvement')}
                  />
                )}

                {activeRoom === 'improvement' && (
                  <DepartmentImprovementPanel
                    documents={documents}
                    activeDocument={activeDocument}
                    mistakes={mistakes}
                    onSelectDocument={setActiveDocId}
                    onGoToUpload={() => enterRoom('upload')}
                    onGoToAnalysis={() => enterRoom('analysis')}
                  />
                )}

                {activeRoom === 'write' && (
                  <WriteStudioPage
                    userId={profile.uid}
                    zenMode={false}
                    onToggleZen={setZenStudioMode}
                    initialDoc={studioLinkedDoc}
                    onAnalyzedIntoOffice={(doc) => {
                      handleDocumentSaved(doc);
                      enterRoom('analysis');
                    }}
                  />
                )}

                {activeRoom === 'code' && <CodeAnalyzerPage userId={profile.uid} />}

                {activeRoom === 'intelligence' && (
                  <IntelligenceSuitePanel
                    documents={documents}
                    activeDocument={activeDocument}
                  />
                )}

                {activeRoom === 'media' && <MediaLiveStudioPanel />}

                {activeRoom === 'admin' && (
                  <AdminDashboardPanel
                    currentProfile={profile}
                    onDocumentDeleted={handleDocumentDeleted}
                  />
                )}
              </motion.div>
            </main>
          )}
        </div>
      )}
    </div>
  );
}
