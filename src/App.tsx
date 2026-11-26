import { useEffect, useRef } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider, useFeedback } from './components/Feedback';
import { I18nProvider, useI18n } from './lib/i18n';
import { usePwaState } from './lib/pwa';
import Categories from './routes/Categories';
import CreateCategory from './routes/CreateCategory';
import CategoryDetail from './routes/CategoryDetail';
import PlaySetup from './routes/PlaySetup';
import Play from './routes/Play';
import CardLink from './routes/CardLink';
import Scan from './routes/Scan';
import Print from './routes/Print';
import Settings from './routes/Settings';
import { BuildLogList, BuildLogView } from './routes/BuildLogs';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function OfflineReadyNotifier() {
  const { justCached } = usePwaState();
  const { toast } = useFeedback();
  const { t } = useI18n();
  const notified = useRef(false);

  useEffect(() => {
    if (justCached && !notified.current) {
      notified.current = true;
      toast.success(t('pwa.offlineReadyToast'));
    }
  }, [justCached, toast, t]);

  return null;
}

export default function App() {
  return (
    <I18nProvider>
      <FeedbackProvider>
        <OfflineReadyNotifier />
        <HashRouter>
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<PlaySetup />} />
            <Route path="/categories" element={<Categories />} />
            <Route path="/categories/new" element={<CreateCategory />} />
            <Route path="/categories/:id" element={<CategoryDetail />} />
            <Route path="/play" element={<PlaySetup />} />
            <Route path="/play/game" element={<Play />} />
            <Route path="/c/:payload" element={<CardLink />} />
            <Route path="/scan" element={<Scan />} />
            <Route path="/print" element={<Print />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/logs" element={<BuildLogList />} />
            <Route path="/logs/:id" element={<BuildLogView />} />
            <Route path="*" element={<PlaySetup />} />
          </Routes>
        </HashRouter>
      </FeedbackProvider>
    </I18nProvider>
  );
}
