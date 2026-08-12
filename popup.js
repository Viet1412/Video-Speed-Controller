// Extension Popup Logic
document.addEventListener('DOMContentLoaded', () => {
  const DEFAULT_SETTINGS = {
    enabled: true,
    currentSpeed: 1.0,
    speedStep: 0.25,
    minSpeed: 0.25,
    maxSpeed: 5.0,
    resetSpeed: 1.0,
    whitelistedSites: ['netflix.com'],
    showOverlay: true
  };

  let currentSettings = { ...DEFAULT_SETTINGS };
  let currentDomain = 'example.com';

  const extensionEnabled = document.getElementById('extensionEnabled');
  const speedBadge = document.getElementById('speedBadge');
  const btnDecrease = document.getElementById('btnDecrease');
  const btnReset = document.getElementById('btnReset');
  const btnIncrease = document.getElementById('btnIncrease');
  const stepBtns = document.querySelectorAll('.step-btn');
  const minSpeedInput = document.getElementById('minSpeed');
  const maxSpeedInput = document.getElementById('maxSpeed');
  const siteDomainLabel = document.getElementById('siteDomainLabel');
  const siteStatusText = document.getElementById('siteStatusText');
  const btnToggleSiteWhitelist = document.getElementById('btnToggleSiteWhitelist');
  const savedIndicator = document.getElementById('savedIndicator');
  const openOptionsLink = document.getElementById('openOptionsLink');

  // Load current tab domain and settings
  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].url) {
        try {
          const url = new URL(tabs[0].url);
          currentDomain = url.hostname.replace(/^www\./, '');
        } catch (e) {
          currentDomain = 'this site';
        }
      }
      updateSiteUI();
    });

    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      currentSettings = { ...currentSettings, ...items };
      renderSettings();
    });
  } else {
    renderSettings();
  }

  function showSaved() {
    savedIndicator.classList.add('visible');
    setTimeout(() => {
      savedIndicator.classList.remove('visible');
    }, 1500);
  }

  function saveSettings() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set(currentSettings, () => {
        showSaved();
        notifyTabsAndBadge();
      });
    }
  }

  function notifyTabsAndBadge() {
    const isWhitelisted = isSiteWhitelisted(currentDomain);
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        action: 'updateSpeed',
        speed: currentSettings.currentSpeed,
        isWhitelisted: isWhitelisted
      });
    }

    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          chrome.tabs.sendMessage(tabs[0].id, {
            action: 'applySpeed',
            speed: currentSettings.currentSpeed
          });
        }
      });
    }
  }

  function isSiteWhitelisted(domain) {
    return currentSettings.whitelistedSites.some(site => site.trim() && domain.toLowerCase().includes(site.trim().toLowerCase()));
  }

  function updateSiteUI() {
    siteDomainLabel.textContent = currentDomain;
    const whitelisted = isSiteWhitelisted(currentDomain);
    if (whitelisted) {
      siteStatusText.textContent = '⛔ Extension Disabled on Site';
      btnToggleSiteWhitelist.textContent = 'Enable Site';
      btnToggleSiteWhitelist.className = 'btn-outline';
    } else {
      siteStatusText.textContent = '⚡ Extension Active';
      btnToggleSiteWhitelist.textContent = 'Disable Site';
      btnToggleSiteWhitelist.className = 'btn-outline danger';
    }
  }

  function renderSettings() {
    extensionEnabled.checked = currentSettings.enabled;
    speedBadge.textContent = currentSettings.currentSpeed.toFixed(2) + 'x';
    minSpeedInput.value = currentSettings.minSpeed;
    maxSpeedInput.value = currentSettings.maxSpeed;

    stepBtns.forEach(btn => {
      const stepVal = parseFloat(btn.dataset.step);
      if (stepVal === currentSettings.speedStep) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    updateSiteUI();
  }

  // Event Listeners
  extensionEnabled.addEventListener('change', (e) => {
    currentSettings.enabled = e.target.checked;
    saveSettings();
  });

  btnIncrease.addEventListener('click', () => {
    let newSpeed = currentSettings.currentSpeed + currentSettings.speedStep;
    newSpeed = Math.min(currentSettings.maxSpeed, Math.max(currentSettings.minSpeed, newSpeed));
    currentSettings.currentSpeed = Math.round(newSpeed * 100) / 100;
    renderSettings();
    saveSettings();
  });

  btnDecrease.addEventListener('click', () => {
    let newSpeed = currentSettings.currentSpeed - currentSettings.speedStep;
    newSpeed = Math.min(currentSettings.maxSpeed, Math.max(currentSettings.minSpeed, newSpeed));
    currentSettings.currentSpeed = Math.round(newSpeed * 100) / 100;
    renderSettings();
    saveSettings();
  });

  btnReset.addEventListener('click', () => {
    currentSettings.currentSpeed = currentSettings.resetSpeed || 1.0;
    renderSettings();
    saveSettings();
  });

  stepBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      currentSettings.speedStep = parseFloat(btn.dataset.step);
      renderSettings();
      saveSettings();
    });
  });

  minSpeedInput.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value) || 0.25;
    currentSettings.minSpeed = val;
    saveSettings();
  });

  maxSpeedInput.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value) || 5.0;
    currentSettings.maxSpeed = val;
    saveSettings();
  });

  btnToggleSiteWhitelist.addEventListener('click', () => {
    const whitelisted = isSiteWhitelisted(currentDomain);
    if (whitelisted) {
      currentSettings.whitelistedSites = currentSettings.whitelistedSites.filter(site => !currentDomain.includes(site.toLowerCase()));
    } else {
      currentSettings.whitelistedSites.push(currentDomain);
    }
    updateSiteUI();
    saveSettings();
  });

  if (openOptionsLink) {
    openOptionsLink.addEventListener('click', (e) => {
      e.preventDefault();
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
    });
  }
});
