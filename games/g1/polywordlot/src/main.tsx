import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import '../registration.js';
import { setLanguageMessagesGame } from './data/languageLoader';
import { mountPortraitGate } from '../../../../app/play/portrait-gate.js';
import '../../../../app/play/portrait-gate.css';
import '../../../../app/play/header-chrome.css';
import '../../../../app/help/help.css';
import '../../../../public/styles/index.css';
import './styles.css';

setLanguageMessagesGame('polywordlot');
mountPortraitGate();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
