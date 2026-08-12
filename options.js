document.addEventListener('DOMContentLoaded', () => {
  const textarea = document.getElementById('whitelistedDomains');
  const resetShortcutInput = document.getElementById('resetShortcut');
  const saveBtn = document.getElementById('saveBtn');
  const status = document.getElementById('status');

  chrome.storage.sync.get({ whitelistedSites: [], resetShortcut: 'Ctrl+0' }, (items) => {
    textarea.value = items.whitelistedSites.join('\n');
    resetShortcutInput.value = items.resetShortcut;
  });

  saveBtn.addEventListener('click', () => {
    const list = textarea.value.split('\n').map(s => s.trim()).filter(Boolean);
    chrome.storage.sync.set({
      whitelistedSites: list,
      resetShortcut: resetShortcutInput.value
    }, () => {
      status.textContent = 'Saved successfully!';
      setTimeout(() => status.textContent = '', 2000);
    });
  });
});
