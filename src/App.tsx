import { Compass } from 'lucide-react';
import { RouterProvider, useRouter } from './lib/router';
import { PreferencesProvider } from './state/Preferences';
import { AppDataProvider } from './state/AppData';
import { AppShell } from './components/Layout';
import { EmptyState } from './components/UI';
import { OverviewPage } from './pages/OverviewPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { NetworkPage } from './pages/NetworkPage';
import { ClustersPage } from './pages/ClustersPage';
import { RiskPage } from './pages/RiskPage';
import { PerformancePage } from './pages/PerformancePage';
import { DataPage } from './pages/DataPage';
import { SettingsPage } from './pages/SettingsPage';

function Routes() {
  const { path, navigate } = useRouter();
  switch (path) {
    case '/':
      return <OverviewPage />;
    case '/transactions':
      return <TransactionsPage />;
    case '/network':
      return <NetworkPage />;
    case '/clusters':
      return <ClustersPage />;
    case '/risk':
      return <RiskPage />;
    case '/performance':
      return <PerformancePage />;
    case '/data':
      return <DataPage />;
    case '/settings':
      return <SettingsPage />;
    default:
      return (
        <div className="page-pad">
          <div className="panel not-found-panel">
            <EmptyState
              icon={<Compass size={22} />}
              title="Page not found"
              message={`No workspace view exists at “${path}”. Use the navigation to return to the overview, or jump straight to the network graph.`}
              action={
                <div className="not-found-actions">
                  <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
                    Back to overview
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => navigate('/network')}>
                    Open network graph
                  </button>
                </div>
              }
            />
          </div>
        </div>
      );
  }
}

export function App() {
  return (
    <RouterProvider>
      <PreferencesProvider>
        <AppDataProvider>
          <AppShell>
            <Routes />
          </AppShell>
        </AppDataProvider>
      </PreferencesProvider>
    </RouterProvider>
  );
}
