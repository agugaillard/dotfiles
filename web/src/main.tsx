import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { NotificationsProvider } from './Notifications';
import { AppSettingsProvider } from './lib/appSettings';
import { I18nProvider } from './lib/i18n';
import { ViewContextProvider } from './lib/viewContext';
import { ThemeProvider } from './theme';
import { UIProvider } from './ui';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <AppSettingsProvider>
        <NotificationsProvider>
          <ThemeProvider>
            <UIProvider>
              <BrowserRouter>
                <ViewContextProvider>
                  <App />
                </ViewContextProvider>
              </BrowserRouter>
            </UIProvider>
          </ThemeProvider>
        </NotificationsProvider>
      </AppSettingsProvider>
    </I18nProvider>
  </StrictMode>,
);
