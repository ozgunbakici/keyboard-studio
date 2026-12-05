import {Suspense, lazy, useEffect} from 'react';
import {useSelectedSession, useStudio} from '@/state/store';
import {ConfirmHost} from '@/ui/components/Dialog';
import {Backdrop} from '@/ui/layout/Backdrop';
import {Sidebar} from '@/ui/layout/Sidebar';
import {Toasts} from '@/ui/layout/Toasts';
import {TopBar} from '@/ui/layout/TopBar';
import {SessionStateScreen, WelcomeScreen} from '@/ui/panes/ConnectScreen';
import {KeymapPane} from '@/ui/panes/KeymapPane';

const BackupsPane = lazy(() => import('@/ui/panes/BackupsPane').then((m) => ({default: m.BackupsPane})));
const DefinitionsPane = lazy(() => import('@/ui/panes/DefinitionsPane').then((m) => ({default: m.DefinitionsPane})));
const FirmwarePane = lazy(() => import('@/ui/panes/FirmwarePane').then((m) => ({default: m.FirmwarePane})));
const KeychronPane = lazy(() => import('@/ui/panes/KeychronPane').then((m) => ({default: m.KeychronPane})));
const LibraryPane = lazy(() => import('@/ui/panes/LibraryPane').then((m) => ({default: m.LibraryPane})));
const LightingPane = lazy(() => import('@/ui/panes/LightingPane').then((m) => ({default: m.LightingPane})));
const MagneticPane = lazy(() => import('@/ui/panes/MagneticPane').then((m) => ({default: m.MagneticPane})));
const MacrosPane = lazy(() => import('@/ui/panes/MacrosPane').then((m) => ({default: m.MacrosPane})));
const SettingsPane = lazy(() => import('@/ui/panes/SettingsPane').then((m) => ({default: m.SettingsPane})));
const VialPane = lazy(() => import('@/ui/panes/VialPane').then((m) => ({default: m.VialPane})));
const TesterPane = lazy(() => import('@/ui/panes/TesterPane').then((m) => ({default: m.TesterPane})));
const TypingPane = lazy(() => import('@/ui/panes/TypingPane').then((m) => ({default: m.TypingPane})));

const keyboardPanes = {
  keymap: KeymapPane,
  macros: MacrosPane,
  lighting: LightingPane,
  keychron: KeychronPane,
  vial: VialPane,
  tester: TesterPane,
};

const useTheme = () => {
  const theme = useStudio((s) => s.settings.theme);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
};

const Content = () => {
  const pane = useStudio((s) => s.pane);
  const session = useSelectedSession();
  if (pane === 'library') return <LibraryPane />;
  if (pane === 'typing') return <TypingPane />;
  if (pane === 'backups') return <BackupsPane />;
  if (pane === 'definitions') return <DefinitionsPane />;
  if (pane === 'firmware') return <FirmwarePane />;
  if (pane === 'settings') return <SettingsPane />;
  if (pane === 'magnetic') return <MagneticPane />;
  if (!session) return <WelcomeScreen />;
  if (session.status !== 'ready') return <SessionStateScreen session={session} />;
  const Pane = keyboardPanes[pane];
  return <Pane />;
};

export const App = () => {
  useTheme();
  return (
    <div className="flex h-full min-h-0">
      <Backdrop />
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col" style={{background: 'var(--main-tint)'}}>
        <TopBar />
        <div className="min-h-0 flex-1 overflow-auto">
          <Suspense fallback={<div className="flex h-full min-h-40 items-center justify-center text-sm text-faint">Yükleniyor…</div>}>
            <Content />
          </Suspense>
        </div>
      </main>
      <Toasts />
      <ConfirmHost />
    </div>
  );
};
