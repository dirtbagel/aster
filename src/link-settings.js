// Settings › Network access: the phone link's install (with its warning), the switch, pairing,
// Connected devices with Forget, the alert log, the phone's own settings and Remove. Only the
// switch here can turn the link on (link.js › switchLink).
import { invoke } from '@tauri-apps/api/core';
import { errText, link, linkReset, offWhileGaming, phoneFps, phoneFx, refreshLink, setPhonePref, switchLink } from './link.js';
import { toast } from './util.js';

export const WARNING = [
  'Turning this on lets data leave Aster to devices on your home network, which carries a security risk.',
  'You use it at your own risk: Aster and its developer are not liable for anything that happens through its use.',
];

let asking = ''; // 'install', 'remove' or 'forget:<id>' while a question is showing
let ticked = false;
let working = false; // while Aster Link is being installed
let devices = [];
let entries = [];
let timer = 0;

const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (text, fn, cls = 'set-btn') => { const b = mk('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
const row = (label, desc, ...right) => {
  const r = mk('div', 'choice-row set-action');
  r.append(mk('span', '', label));
  if (desc) r.dataset.desc = desc;
  const t = mk('span', 'pl-btns');
  t.append(...right);
  r.append(t);
  return r;
};

export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const when = (ms) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

async function load(redraw) {
  const [d, l] = await Promise.all([invoke('link_devices').catch(() => devices), invoke('link_log').catch(() => entries)]);
  if (JSON.stringify([d, l]) !== JSON.stringify([devices, entries])) { devices = d; entries = l; redraw(); }
}

/** The warning box: the two sentences, a tick, Cancel and Install (only once ticked). */
export function warningBox(onCancel, onInstall) {
  const box = mk('div', 'lk-warn');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Before you install');
  box.append(mk('b', 'lk-warn-t', 'Before you install'));
  for (const s of WARNING) box.append(mk('p', 'lk-warn-p', s));
  const lab = mk('label', 'lk-tick');
  const cb = mk('input');
  cb.type = 'checkbox';
  cb.checked = ticked;
  lab.append(cb, mk('span', '', 'I understand the risk'));
  const go = button('Install', null, 'pill-btn');
  go.disabled = !ticked;
  const cancel = button('Cancel', onCancel, 'ghost-btn');
  // The button answers the moment it is pressed; copying Aster Link in can take a few seconds.
  const busy = () => { go.textContent = 'Installing…'; go.classList.add('lk-busy'); go.disabled = cancel.disabled = cb.disabled = true; };
  go.onclick = () => { if (working) return; working = true; busy(); onInstall(); };
  if (working) busy();
  cb.onchange = () => { ticked = cb.checked; go.disabled = !ticked; };
  const btns = mk('div', 'lk-warn-b');
  btns.append(cancel, go);
  box.append(lab, btns);
  return box;
}

function pairRows() {
  if (!link.running) {
    const text = link.paused ? 'Closed while you play. It opens again when the game ends.' : link.error || 'Starting…';
    const r = mk('p', 'set-note', text);
    return [r];
  }
  const box = mk('div', 'lk-pair');
  const qr = mk('div', 'lk-qr');
  if (link.qr) qr.innerHTML = link.qr; else qr.append(mk('span', 'lk-qr-none', link.code ? 'No home network address found' : 'No code showing'));
  qr.setAttribute('role', 'img');
  qr.setAttribute('aria-label', link.code ? `QR code for pairing with code ${link.code}` : 'No pairing code showing');
  const side = mk('div', 'lk-pair-s');
  side.append(mk('span', 'lk-pair-h', 'Pair a phone'));
  side.append(mk('span', 'lk-pair-d', 'Scan the code with the phone’s camera, or open the address in its browser and type the code. The phone must be on this Wi-Fi.'));
  if (link.code) {
    const code = mk('span', 'lk-code', link.code.replace(/(\d{3})(\d{3})/, '$1 $2'));
    code.setAttribute('aria-label', `Code ${link.code}`);
    const left = mk('span', 'lk-left', '');
    side.append(code, left);
    const until = Date.now() + link.codeLeft * 1000;
    const paint = () => {
      const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      left.textContent = s > 0 ? `Works for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Ran out';
      if (!s || !left.isConnected) clearInterval(timer);
    };
    clearInterval(timer);
    paint();
    timer = setInterval(paint, 1000);
  }
  if (link.url) side.append(mk('span', 'lk-url', link.url));
  side.append(button(link.code ? 'New code' : 'Show a code', () => invoke('link_new_code').catch((e) => toast(errText(e)))));
  box.append(qr, side);
  return [box];
}

function deviceRows(redraw) {
  if (!devices.length) return [mk('p', 'set-note', 'No phones paired yet.')];
  return devices.map((d) => {
    if (asking === `forget:${d.id}`) {
      return row(`Forget ${d.name}?`, 'It’s disconnected at once and needs pairing again.',
        button('Forget', async () => { asking = ''; await invoke('link_forget', { id: d.id }).catch((e) => toast(errText(e))); await load(redraw); redraw(); }),
        button('Keep', () => { asking = ''; redraw(); }));
    }
    const status = d.online ? 'Connected now' : `Last seen ${ago(d.lastSeen)}`;
    const r = row(d.name, `${status}${d.auto ? ' · Reconnects by itself' : ''}`, button('Forget', () => { asking = `forget:${d.id}`; redraw(); }));
    r.classList.add('lk-dev');
    if (d.online) r.classList.add('on');
    return r;
  });
}

function logRows() {
  if (!entries.length) return [mk('p', 'set-note', 'Nothing yet. Aster writes here if it finds the phone link running while it’s off, or turns it off by itself.')];
  return entries.slice(0, 10).map((e) => {
    const r = mk('div', `lk-log lk-k-${e.kind}`);
    r.append(mk('span', 'lk-log-t', `${e.kind === 'alert' ? 'Alert' : 'Note'} · ${when(e.at)}${e.answer ? ` · ${e.answer === 'yes' ? 'You said it was you' : 'You said to keep it off'}` : ''}`));
    for (const f of [...e.found, ...e.done]) r.append(mk('span', 'lk-log-l', f));
    for (const f of e.failed ?? []) r.append(mk('span', 'lk-log-l lk-log-f', f));
    return r;
  });
}

/** Aster's firewall rule, still there with the link off (not while it's being removed right now). */
function ruleRows() {
  if (!link.ruleLeft || link.busy) return [];
  return [row('Firewall rule left behind', 'The phone link is off, but its firewall rule is still there. Remove it to tidy up; Windows asks for permission.',
    button('Remove', () => invoke('link_remove_rule').then(() => toast('Firewall rule removed.')).catch((e) => toast(errText(e))).finally(refreshLink)))];
}

/** Forgets a half-answered question (and the risk tick) when Settings is left. */
export function resetLinkAsk() { if (working) return; asking = ''; ticked = false; }

/** The groups of Settings › Network access. */
export function linkSettingsGroups(group, { sw, choice }, redraw) {
  load(redraw);
  const intro = mk('p', 'set-note lk-intro', 'Aster on your phone: the song, controls, visualizer and pages, in the phone’s browser over your home Wi-Fi. No app, no account, nothing through the internet.');
  if (!link.installed) {
    const rows = [intro];
    const ask = () => warningBox(() => { asking = ''; ticked = false; redraw(); }, async () => {
        try { await invoke('link_install'); toast('Network access installed. It stays off until you switch it on.'); } catch (e) { toast(errText(e)); }
        asking = '';
        ticked = false;
        await refreshLink();
        working = false;
        redraw();
      });
    if (asking === 'install') rows.push(ask());
    else {
      const r = row('Network access', 'Installs Aster Link, the small program the phone link needs. Nothing turns on until you switch it on.', button('Install…', () => {
        // Swapped in place: drawing the whole of Settings again would make the press feel late.
        asking = 'install';
        const box = ask();
        r.replaceWith(box);
        box.querySelector('input').focus({ preventScroll: true });
      }));
      if (!link.bundled) { const b = r.querySelector('button'); b.disabled = true; b.title = 'This copy of Aster came without Aster Link.'; }
      rows.push(r);
    }
    // Something can still be found, or left behind, where Aster Link isn't installed.
    rows.push(...ruleRows());
    return [
      group('Phone link', rows, 'Off and unable to connect until you install it and switch it on.'),
      ...(entries.length ? [group('Alert log', logRows())] : []),
    ];
  }

  const swRow = sw('Let my phone connect', () => link.on, async (on) => { await switchLink(on); });
  swRow.dataset.desc = 'Starts Aster Link and lets phones on your home network in (private networks only). Windows asks for permission each time, to add or remove its firewall rule.';
  if (link.busy) swRow.disabled = true;
  const rows = [intro, swRow];
  if (link.busy) rows.push(mk('p', 'set-note', 'Windows may ask for permission. This finishes once you answer.'));
  else if (link.on) rows.push(...pairRows());
  const gameRow = sw('Phone link off while gaming', () => offWhileGaming(), (on) => setPhonePref('linkGameOff', on ? '1' : '0'));
  gameRow.dataset.desc = 'Closes Aster Link while a game runs and opens it again after. Off: phones stay connected and show just the song and controls.';
  rows.push(gameRow);
  rows.push(...ruleRows());

  const devRows = deviceRows(redraw);
  if (link.running) devRows.push(row('Disconnect all and new codes', 'Every phone is dropped and forgotten, and a new code shows.', button('Disconnect all', () => linkReset())));

  const fx = sw('Effects on the phone', () => phoneFx(), (on) => setPhonePref('phoneFx', on ? '1' : '0'));
  fx.dataset.desc = 'Stars, aura and the living background, as on this PC. Off saves the phone’s battery.';
  const fps = choice('Frame rate', [['15', '15'], ['30', '30'], ['60', '60']], () => String(phoneFps()), (k) => setPhonePref('phoneFps', k));
  fps.dataset.desc = 'Lower is kinder to the phone’s battery. Drawing stops when its screen is off.';

  const remove = asking === 'remove'
    ? row('Remove network access?', 'Deletes Aster Link, its firewall rule and every paired phone. Windows may ask for permission.',
      button('Remove', async () => {
        asking = '';
        try { await invoke('link_remove'); toast('Network access removed.'); } catch (e) { toast(errText(e)); }
        await refreshLink();
        redraw();
      }), button('Keep', () => { asking = ''; redraw(); }))
    : row('Remove network access', 'Deletes Aster Link and its firewall rule, and forgets every phone.', button('Remove…', () => { asking = 'remove'; redraw(); }));

  return [
    group('Phone link', rows, 'Turning this on lets data leave Aster to devices on your home network. You use it at your own risk.'),
    group('Connected devices', devRows),
    group('Alert log', logRows()),
    group('Phone', [fx, fps], 'Every setting stays on this PC. The phone follows Aster’s look and has no Settings page of its own.'),
    group('Remove', [remove], 'Honest limit: the phone link can’t stop other programs. Malware already on this PC could run a server of its own.'),
  ];
}
