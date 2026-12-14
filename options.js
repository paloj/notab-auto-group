const form = document.getElementById('settings');
const fields = document.getElementById('fields');
const nameInput = document.getElementById('name');
const colorInput = document.getElementById('color');
const status = document.getElementById('status');

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get('groupSettings');
    const settings = normalizeSettings(stored.groupSettings);
    nameInput.value = settings.name;
    colorInput.value = settings.color;
    fields.disabled = false;
  } catch (error) {
    status.textContent = 'Could not load settings. Close and reopen settings to retry.';
  }
}

nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!nameInput.value.trim()) {
    nameInput.setCustomValidity('Enter a group name.');
    nameInput.reportValidity();
    return;
  }
  fields.disabled = true;
  status.textContent = '';
  try {
    const groupSettings = normalizeSettings({ name: nameInput.value, color: colorInput.value });
    await chrome.storage.local.set({ groupSettings });
    nameInput.value = groupSettings.name;
    status.textContent = 'Settings saved.';
  } catch (error) {
    status.textContent = 'Could not save settings. Please try again.';
  } finally {
    fields.disabled = false;
  }
});
void loadSettings();
