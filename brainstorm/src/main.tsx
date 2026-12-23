import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
// Прямой путь в node_modules: package exports не открывает подпуть со стилями.
import '../node_modules/@excalidraw/excalidraw/dist/prod/index.css';

// Шрифты и локали Excalidraw лежат локально в public/excalidraw-assets,
// чтобы холст работал без CDN (Mini App, офлайн).
// Путь считаем от текущего URL: приложение может лежать в подпапке (/brainstorm-app/).
(window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH =
  new URL('./excalidraw-assets/', window.location.href).href;

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
