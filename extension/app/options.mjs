import {endpoint} from './wire.mjs';
import {settings} from './settings.mjs';
const url = document.querySelector('#endpoint'), token = document.querySelector('#token');
const status = document.querySelector('[role=status]');
try { url.value = (await settings())?.url ?? ''; }
catch { status.textContent = 'Could not read settings.'; }

async function save(clear) {
  let value;
  if (!clear) {
    try { value = {url:endpoint(url.value),token:token.value}; }
    catch { status.textContent = 'Use WSS, or WS on loopback, without credentials or fragments.'; return; }
  }
  try {
    await settings('readwrite',value);
    token.value = '';
    if (clear) url.value = '';
    await chrome.runtime.sendMessage({type:'settings-changed'}).catch(() => {});
    status.textContent = clear ? 'Cleared.' : 'Saved.';
  } catch { status.textContent = 'Could not write settings.'; }
}
document.querySelector('form').onsubmit = e => { e.preventDefault(); save(false); };
document.querySelector('#clear').onclick = () => save(true);
document.querySelector('fieldset').disabled = false;
