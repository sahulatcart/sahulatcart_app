/*
 * Sahulatcart website chat. A shop adds one line to its website:
 *   <script src="https://www.sahulatcart.com/widget.js" data-shop="SHOP_ID" async></script>
 * Options: data-side="left". For testing: data-api, a server other than the live one, and data-site, which
 * of the shop's websites our own test page stands in for (ignored anywhere else).
 * The server is backend/src/web-chat/routes.ts. There is no icon until the chat is switched on for the shop.
 *
 * Everything is drawn inside a shadow root, so the shop's styles cannot change the chat and the chat
 * cannot change the shop's page. If anything fails while starting, there is simply no icon.
 */
(() => {
  const tag = document.currentScript;
  if (!tag || !tag.dataset.shop || window.sahulatcartChat) return;
  window.sahulatcartChat = true;

  const shop = tag.dataset.shop;
  const api = `${tag.dataset.api || 'https://appbackend-production-dae8.up.railway.app'}/api/v1/web-chat/${encodeURIComponent(shop)}`;
  const site = tag.dataset.site;
  const key = `sahulatcart-chat-${shop}${site ? `-${site}` : ''}`;
  // While the owner is replying: every 4 seconds. Otherwise every 20, and not at all after 5 quiet minutes.
  const TICK_MS = 4000;
  const SLOW_MS = 20000;
  const QUIET_MS = 5 * 60000;
  const OWNER_MS = 60 * 60000;

  // Private windows and strict settings can refuse storage: the chat then lasts until the page is left.
  let visitor = null;
  try { visitor = localStorage.getItem(key); } catch { /* storage refused */ }
  /** The visitor's secret, made at their first message. Whoever has it can read the chat, so it goes only in a header. */
  const secret = () => {
    if (visitor) return;
    visitor = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(key, visitor); } catch { /* storage refused */ }
  };

  const call = async (path, options = {}) => {
    const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(visitor ? { 'x-visitor': visitor } : {}), ...(site ? { 'x-site': site } : {}) };
    const res = await fetch(api + path, { ...options, headers });
    if (!res.ok) throw Object.assign(new Error(`chat ${res.status}`), { status: res.status });
    return res.json();
  };

  /** el('button', { class: 'x', onclick }, 'text', node…). Text is always set as text, never as HTML. */
  const el = (name, props = {}, ...children) => {
    const node = document.createElement(name);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  };
  const icon = (path) => {
    const box = document.createElement('span');
    box.className = 'icon';
    box.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    return box;
  };
  const CHAT = '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>';
  const CLOSE = '<path d="M18 6 6 18M6 6l12 12"/>';
  const SEND = '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>';
  const PHOTO = '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>';
  const FILE = '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h6M8 13h8M8 17h5"/>';

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;margin:0;font:400 15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:normal}
    [hidden]{display:none!important}
    .root{--c:#1b7f6c;position:fixed;bottom:max(20px,env(safe-area-inset-bottom));right:20px;z-index:2147483000;color:#0a0d13}
    .root.left{right:auto;left:20px}
    button{border:0;cursor:pointer;color:inherit;background:none}
    button:focus-visible,a:focus-visible{outline:3px solid #0a0d13;outline-offset:2px}
    .icon{display:grid;place-items:center}.icon svg{width:24px;height:24px}
    .launch{position:relative;width:60px;height:60px;border-radius:50%;background:var(--c);color:#fff;box-shadow:0 8px 24px rgba(10,13,19,.28);display:grid;place-items:center}
    .launch .icon svg{width:28px;height:28px}
    .dot{position:absolute;top:2px;right:2px;width:16px;height:16px;border-radius:50%;background:#d92d20;border:2px solid #fff}
    .panel{position:absolute;bottom:0;right:0;width:380px;height:min(620px,calc(100vh - 40px));display:flex;flex-direction:column;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 18px 60px rgba(10,13,19,.32)}
    .left .panel{right:auto;left:0}
    header{display:flex;align-items:center;gap:12px;padding:14px 10px 14px 18px;background:var(--c);color:#fff}
    header b{display:block;font-weight:700;font-size:17px;line-height:1.25}header small{font-size:13px}
    header div{flex:1;min-width:0;overflow-wrap:anywhere}
    header button{width:44px;height:44px;border-radius:50%}header button:hover{background:rgba(255,255,255,.16)}
    header button:focus-visible{outline-color:#fff}
    .log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:16px;background:#f3f5f7;display:flex;flex-direction:column;gap:8px}
    .m{max-width:84%;padding:9px 13px;border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere;background:#fff;align-self:flex-start;border-bottom-left-radius:5px;box-shadow:0 1px 1px rgba(10,13,19,.08)}
    .m.me{align-self:flex-end;background:var(--c);color:#fff;border-radius:16px 16px 5px 16px}
    .m.pic{padding:5px 5px 9px}.m.pic span{display:block;padding:7px 8px 0}
    .m img{display:block;width:100%;min-width:200px;max-height:260px;object-fit:cover;border-radius:12px;background:#e6eaee}
    .m a{display:flex;align-items:center;gap:10px;margin-top:8px;padding:10px 12px;border-radius:10px;background:#eef2f4;color:#0a0d13;font-weight:600;text-decoration:none;overflow-wrap:anywhere}
    .m a:hover{text-decoration:underline}
    .quick{display:flex;flex-wrap:wrap;gap:8px}
    .quick button{min-height:44px;padding:8px 16px;border:2px solid var(--c);border-radius:22px;background:#fff;color:var(--c);font-weight:600}
    .quick button:hover{background:#e6f4f1}
    .failed{align-self:flex-end;min-height:44px;color:#b42318;font-size:14px;text-decoration:underline}
    .typing{display:flex;gap:5px;padding:15px 14px}
    .typing i{width:8px;height:8px;border-radius:50%;background:#7c8694;animation:b 1.2s infinite}
    .typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
    @keyframes b{0%,60%,100%{opacity:.35;transform:none}30%{opacity:1;transform:translateY(-4px)}}
    form{display:flex;align-items:flex-end;gap:8px;padding:10px 10px 4px 14px;border-top:1px solid #dfe3e8}
    textarea{flex:1;min-width:0;height:44px;max-height:120px;resize:none;overflow-y:hidden;border:1px solid #aab2bd;border-radius:22px;padding:10px 16px;font-size:16px;line-height:22px;color:#0a0d13;background:#fff}
    textarea::placeholder{color:#5b6273}
    textarea:focus{outline:2px solid var(--c);outline-offset:0;border-color:transparent}
    form button{flex:none;width:44px;height:44px;border-radius:50%;background:var(--c);color:#fff}
    form button .icon svg{width:20px;height:20px}
    .proof{padding:10px 14px 0;border-top:1px solid #dfe3e8}.proof:not([hidden])+form{border-top:0}
    .proof label{display:flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:8px 14px;border-radius:22px;background:#e6f4f1;color:#0a0d13;font-weight:600;cursor:pointer}
    .proof label:hover{background:#d6ece7}.proof input:focus-visible+label{outline:3px solid #0a0d13;outline-offset:2px}
    footer{padding:2px 14px max(8px,env(safe-area-inset-bottom));text-align:center}
    footer a{font-size:12px;color:#5b6273;text-decoration:none}footer a:hover{text-decoration:underline}
    .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    @media(max-width:520px){.root.open{inset:0}.root.open .panel{position:fixed;inset:0;width:auto;height:auto;border-radius:0}}
    @media(prefers-reduced-motion:reduce){.typing i{animation:none}}`;

  function start(name) {
    const greeting = `Assalam o Alaikum! ${name} mein khush aamdeed. Kisi product ke bare mein poochna ho to yahan likh dein.`;
    let last = ''; // when the newest message we have was written
    let waiting = 0;
    let live = false; // the owner has the chat
    let readAt = 0;
    let activeAt = Date.now();
    const shown = new Set(); // ids of messages on the page: this visitor's own come back when the chat is read again

    const dot = el('span', { class: 'dot', hidden: true });
    const launch = el('button', { class: 'launch', type: 'button', 'aria-label': 'Chat kholein', onclick: () => toggle(true) }, icon(CHAT), dot);
    const log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat', tabindex: '0' });
    const typing = el('div', { class: 'm typing', role: 'status', hidden: true }, el('span', { class: 'sr' }, 'Jawab aa raha hai'), el('i'), el('i'), el('i'));
    const input = el('textarea', { rows: '1', maxlength: '1000', placeholder: 'Apna message likhein', 'aria-label': 'Apna message likhein', enterkeyhint: 'send' });
    const form = el('form', {}, input, el('button', { type: 'submit', 'aria-label': 'Bhejein' }, icon(SEND)));
    // Shown only while an order of this visitor waits for its payment screenshot: the server says when.
    const photo = el('input', { type: 'file', accept: 'image/*', id: 'photo', class: 'sr' });
    const proof = el('div', { class: 'proof', hidden: true }, photo, el('label', { for: 'photo' }, icon(PHOTO), 'Payment ka screenshot bhejein'));
    const panel = el('section', { class: 'panel', role: 'dialog', 'aria-label': `${name} chat`, hidden: true },
      el('header', {}, el('div', {}, el('b', {}, name), el('small', {}, 'Automatic assistant')),
        el('button', { type: 'button', 'aria-label': 'Chat band karein', onclick: () => toggle(false) }, icon(CLOSE))),
      log, proof, form,
      el('footer', {}, el('a', { href: 'https://www.sahulatcart.com', target: '_blank', rel: 'noopener' }, 'Powered by Sahulatcart')));
    const root = el('div', { class: `root${tag.dataset.side === 'left' ? ' left' : ''}` }, panel, launch);
    const host = document.createElement('sahulatcart-chat');
    host.style.cssText = 'all:initial!important'; // a page rule on the element itself would beat :host
    host.attachShadow({ mode: 'open' }).append(el('style', {}, CSS), root);
    document.body.append(host);

    const isOpen = () => !panel.hidden;
    const toBottom = () => { log.scrollTop = log.scrollHeight; };
    const bubble = (node) => { log.insertBefore(node, typing); toBottom(); return node; };
    const web = (url) => (/^https?:\/\//i.test(url || '') ? url : null);

    function draw(m) {
      if (m.at) last = m.at;
      const id = m.clientId || m.id;
      if (shown.has(id)) return;
      if (id) shown.add(id);
      if (m.from === 'visitor') { bubble(el('div', { class: 'm me' }, m.text)); return; }
      log.querySelector('.quick')?.remove(); // only the newest question can be answered with a tap
      const image = web(m.image);
      const file = m.file && web(m.file.url);
      bubble(el('div', { class: `m${image ? ' pic' : ''}` },
        image && el('img', { src: image, alt: '', onload: toBottom, onerror: (e) => e.target.remove() }),
        m.text && el('span', {}, m.text),
        file && el('a', { href: file, target: '_blank', rel: 'noopener' }, icon(FILE), m.file.name)));
      if (m.buttons?.length) bubble(el('div', { class: 'quick' }, ...m.buttons.map((b) => el('button', { type: 'button', onclick: () => { input.focus(); send(b.title, b.id); } }, b.title))));
      if (!isOpen()) dot.hidden = false;
    }

    function take(r) {
      live = r.live;
      if (r.proof !== undefined) proof.hidden = !r.proof;
      readAt = Date.now();
      if (r.messages.length) activeAt = readAt;
      r.messages.forEach(draw);
    }

    let line = Promise.resolve(); // messages go out one after another, in the order they were written
    const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); // no randomUUID on a page without https
    function send(text, buttonId) {
      log.querySelector('.quick')?.remove();
      deliver('/messages', { text, buttonId }, el('div', { class: 'm me' }, text));
    }
    function deliver(path, body, mine) {
      const id = newId();
      secret();
      activeAt = Date.now();
      shown.add(id);
      bubble(mine);
      const attempt = () => {
        waiting += 1;
        typing.hidden = false;
        toBottom();
        line = line.then(async () => {
          try {
            take(await call(path, { method: 'POST', body: JSON.stringify({ id, after: last || undefined, ...body }) }));
          } catch {
            const again = bubble(el('button', { class: 'failed', type: 'button', onclick: () => { again.remove(); attempt(); } }, 'Message nahi gaya. Dobara bhejein'));
          }
          waiting -= 1;
          typing.hidden = waiting === 0;
          toBottom();
        });
      };
      attempt();
    }

    /** Any picture as a JPEG of at most 1600 pixels: quick to send on a phone, and without the place and time a photo carries. */
    async function jpeg(file) {
      const img = await createImageBitmap(file);
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * k));
      canvas.height = Math.max(1, Math.round(img.height * k));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; // a see-through PNG would turn black
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.85);
    }
    photo.addEventListener('change', async () => {
      const [file] = photo.files;
      photo.value = '';
      if (!file) return;
      try {
        const url = await jpeg(file);
        proof.hidden = true; // back if it does not arrive, or the owner refuses it
        deliver('/proof', { image: url.slice(url.indexOf(',') + 1) }, el('div', { class: 'm me pic' }, el('img', { src: url, alt: 'Payment ka screenshot', onload: toBottom })));
      } catch {
        draw({ from: 'shop', text: 'Ye tasveer khul nahi saki. Payment ka screenshot dobara chunein.' });
      }
    });

    /** Also how the shop owner's own replies arrive. */
    async function refresh() {
      if (!visitor || waiting) return;
      readAt = Date.now();
      try { take(await call(`/messages${last ? `?after=${encodeURIComponent(last)}` : ''}`)); } catch { /* asked again at the next tick */ }
    }

    function toggle(open) {
      panel.hidden = !open;
      launch.hidden = open;
      root.classList.toggle('open', open);
      activeAt = Date.now();
      if (open) { dot.hidden = true; toBottom(); input.focus(); refresh(); } else launch.focus();
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      input.value = '';
      input.style.height = '';
      input.focus();
      if (text) send(text);
    });
    input.addEventListener('input', () => { activeAt = Date.now(); input.style.height = '44px'; input.style.height = `${Math.min(input.scrollHeight + 2, 120)}px`; input.style.overflowY = input.scrollHeight > 118 ? 'auto' : ''; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    // The shop's page may have its own shortcuts: typing here must not trigger them.
    for (const type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, (e) => e.stopPropagation());
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) toggle(false); });
    setInterval(() => {
      if (!isOpen() || document.hidden) return;
      const quiet = Date.now() - activeAt;
      const fast = live && quiet < QUIET_MS;
      if (quiet < (live ? OWNER_MS : QUIET_MS) && (fast || Date.now() - readAt >= SLOW_MS)) refresh();
    }, TICK_MS);

    log.append(typing);
    draw({ from: 'shop', text: greeting });
    dot.hidden = true;
    refresh().then(() => { dot.hidden = true; });
  }

  call('').then(({ name }) => {
    if (document.body) start(name);
    else addEventListener('DOMContentLoaded', () => start(name));
  }).catch(() => { /* chat switched off, wrong website or server down: no icon */ });
})();
