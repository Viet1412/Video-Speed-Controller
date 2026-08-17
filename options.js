document.addEventListener('DOMContentLoaded', () => {
  const textarea = document.getElementById('enabledSitesList');
  const saveBtn = document.getElementById('saveBtn');
  const status = document.getElementById('status');

  chrome.storage.sync.get({ enabledSites: [] }, (items) => {
    textarea.value = items.enabledSites.join('\n');
  });

  saveBtn.addEventListener('click', () => {
    const list = textarea.value.split('\n').map(s => s.trim()).filter(Boolean);
    chrome.storage.sync.set({
      enabledSites: list
    }, () => {
      status.textContent = 'Saved successfully!';
      setTimeout(() => status.textContent = '', 2000);
    });
  });
});
