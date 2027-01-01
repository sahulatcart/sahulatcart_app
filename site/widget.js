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
  // How often the chat is read again, for an hour after the last thing that happened in it. Open: every 4 seconds
  // while the owner is replying, every 20 otherwise, every 60 after 5 quiet minutes. Closed: every 20 with the
  // owner, else every 60. Never for somebody who has not written, and never while the page is not on screen.
  const TICK_MS = 4000;
  const SLOW_MS = 20000;
  const SLOWEST_MS = 60000;
  const QUIET_MS = 5 * 60000;
  const STOP_MS = 60 * 60000;
  const TIMEOUT_MS = 45000;

  // Private windows and strict settings can refuse storage: the chat then lasts until the page is left.
  const kept = (name, value) => {
    try { return value === undefined ? localStorage.getItem(name) : localStorage.setItem(name, value); } catch { return null; }
  };
  let visitor = null;
  /** Another tab, or this page before "Back", may have started the chat since: always look again before making a new key. */
  const known = () => { visitor = visitor || kept(key); return visitor; };
  /** The visitor's secret, made at their first message. Whoever has it can read the chat, so it goes only in a header. True when it is new. */
  const secret = () => {
    if (known()) return false;
    visitor = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    kept(key, visitor);
    return true;
  };

  const call = async (path, options = {}) => {
    const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(visitor ? { 'x-visitor': visitor } : {}), ...(site ? { 'x-site': site } : {}) };
    // A weak signal can leave a request hanging for minutes: given up, it can be sent again.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), path === '/proof' ? 2 * TIMEOUT_MS : TIMEOUT_MS);
    try {
      const res = await fetch(api + path, { ...options, headers, signal: stop.signal });
      if (!res.ok) throw Object.assign(new Error(`chat ${res.status}`), { status: res.status });
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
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
  /** Sahulatcart's mark, flat teal as the brand guidelines want it (the path of assets/logo.svg, in whole numbers). */
  const logo = () => {
    const box = document.createElement('span');
    box.className = 'logo';
    box.innerHTML = '<svg viewBox="5.7 -24.9 1736.2 1422.6" fill="#249e87" aria-hidden="true"><path d="M1527 36C1511 37 1495 40 1484 44C1474 47 1445 60 1439 64C1425 74 1414 83 1403 95C1379 121 1365 151 1351 203C1348 214 1345 227 1343 233C1341 238 1338 251 1335 262C1331 273 1326 292 1322 304C1318 316 1314 329 1314 333C1312 339 1300 378 1293 404C1291 410 1288 419 1287 424C1286 428 1283 436 1282 443C1280 449 1277 460 1274 467C1267 494 1262 511 1258 525C1252 545 1245 569 1242 579C1237 598 1222 648 1215 666C1208 687 1197 701 1180 714C1159 729 1140 735 1113 737C1072 738 1046 744 1015 758C987 770 970 781 948 799C929 815 917 827 904 844C894 857 884 872 884 874C884 874 883 876 881 879C876 887 865 913 860 928C856 941 854 948 849 971C845 989 843 996 838 1007C825 1032 806 1048 779 1055C761 1059 747 1059 551 1059C352 1058 362 1059 351 1053C319 1037 322 984 356 971C360 970 368 970 499 969C657 968 644 969 679 957C706 948 716 943 743 924C761 912 783 888 796 869C818 835 832 790 832 752C832 732 827 699 822 684C820 681 818 674 816 669C811 654 806 645 795 628C782 609 772 596 765 590C748 575 725 558 712 551C708 549 704 547 702 545C694 541 674 533 658 528C650 525 641 523 638 522C631 519 617 516 582 507C512 489 497 483 472 467C452 453 441 436 434 408C425 368 438 330 468 306C485 292 508 282 525 281C529 280 686 280 873 280C1213 280 1213 280 1219 277C1227 275 1236 268 1241 262C1247 255 1249 248 1250 237C1251 211 1239 195 1214 187C1208 186 1189 186 871 185C653 185 529 185 520 186C481 189 428 212 400 239C384 254 363 283 354 303C351 309 344 331 342 342C333 376 335 412 346 447C354 471 360 482 373 498C376 502 381 508 384 511C404 537 441 561 487 578C496 581 531 590 561 597C576 600 606 609 623 615C628 616 636 619 640 620C659 625 680 639 696 655C713 672 721 686 728 705C740 744 739 776 722 812C713 831 693 852 674 860C660 867 650 870 639 873C627 875 627 875 491 876C396 877 353 877 349 878C311 886 289 898 268 923C259 933 256 937 252 947C246 959 240 976 237 990C235 1003 235 1028 237 1039C246 1080 266 1110 301 1132C320 1145 330 1148 361 1151C366 1151 371 1152 371 1153C357 1195 364 1242 390 1279C416 1316 458 1338 504 1338C549 1338 591 1316 617 1279C644 1243 651 1195 636 1153C638 1152 667 1152 700 1152C733 1152 762 1152 765 1152C782 1150 788 1148 799 1146C809 1144 822 1139 829 1135C830 1135 835 1132 839 1130C851 1125 868 1112 887 1095C913 1071 929 1039 940 992C947 959 952 944 962 924C977 896 1000 871 1028 855C1032 853 1056 842 1063 839C1068 837 1086 833 1095 832C1107 830 1144 831 1154 833C1192 842 1226 864 1249 895C1265 916 1269 920 1277 924C1292 932 1312 928 1326 915C1330 910 1336 899 1339 890C1345 865 1320 827 1273 790C1267 785 1260 780 1257 779C1249 773 1249 770 1257 765C1264 759 1272 751 1278 743C1281 738 1283 735 1283 735C1283 734 1285 730 1288 725C1297 710 1299 707 1302 698C1308 683 1315 661 1322 633C1324 626 1328 614 1330 607C1334 594 1338 580 1344 560C1345 555 1348 547 1349 542C1351 537 1353 528 1355 522C1358 512 1368 478 1372 461C1374 456 1378 443 1381 431C1387 410 1390 402 1399 372C1401 364 1405 352 1407 344C1409 335 1413 321 1416 313C1418 304 1423 288 1426 278C1429 268 1432 256 1434 252C1435 248 1438 238 1440 229C1451 188 1455 179 1466 165C1482 145 1500 135 1524 131C1532 129 1543 129 1584 129C1644 129 1646 129 1676 118C1680 116 1681 111 1682 87C1682 63 1681 48 1678 45C1677 44 1675 44 1672 44C1670 44 1666 43 1663 42C1660 41 1652 39 1646 38C1634 35 1634 35 1586 35C1560 35 1533 36 1527 36ZM509 1163C522 1166 530 1172 535 1183C543 1201 540 1219 528 1229C519 1236 514 1238 504 1238C493 1238 487 1235 475 1225C461 1213 461 1186 476 1172C483 1164 497 1161 509 1163ZM350 185C348 186 310 186 268 186C200 186 188 186 181 187C150 193 116 213 98 236C69 273 60 309 69 354C70 363 72 368 88 415C100 448 102 453 112 486C123 521 123 522 133 547C141 569 155 610 155 611C155 613 170 654 177 672C181 681 185 692 187 696C196 722 212 745 229 760C249 778 256 783 283 795C315 809 307 808 476 808C616 808 616 808 623 806C642 799 648 793 654 776C661 757 657 740 642 727C636 722 633 721 624 718C617 716 617 716 486 715C414 715 350 715 343 714C320 712 309 707 293 692C285 683 284 683 278 668C274 660 267 642 262 626C257 610 252 595 251 592C249 588 247 582 246 578C243 568 235 547 233 542C230 536 227 528 214 490C205 461 193 428 183 400C176 382 165 347 163 338C157 308 169 289 195 281C201 280 207 280 246 280C287 280 291 279 294 278C301 274 307 267 316 252C324 236 343 216 355 207C362 203 365 198 366 193C367 186 361 183 350 185ZM931 1080C929 1081 926 1086 924 1090C918 1104 898 1122 882 1128C875 1131 870 1136 870 1141C870 1150 883 1178 895 1195C919 1228 941 1249 971 1268C990 1281 1034 1301 1051 1306C1072 1312 1080 1313 1119 1313C1164 1313 1168 1312 1200 1297C1208 1293 1216 1289 1219 1288C1238 1282 1276 1256 1297 1234C1338 1193 1346 1162 1322 1138C1319 1135 1313 1130 1310 1129C1305 1126 1304 1126 1293 1126C1274 1126 1271 1127 1250 1153C1229 1178 1214 1190 1193 1198C1188 1200 1181 1203 1178 1205C1146 1220 1097 1222 1066 1210C1023 1194 1025 1195 995 1169C978 1156 954 1118 947 1095C944 1084 942 1080 940 1079C937 1077 933 1078 931 1080Z"/></svg>';
    return box;
  };
  const CLOSE = '<path d="M18 6 6 18M6 6l12 12"/>';
  const SEND = '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>';
  const PHOTO = '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>';
  const FILE = '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h6M8 13h8M8 17h5"/>';

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;margin:0;font:400 15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:normal}
    [hidden]{display:none!important}
    .root{--c:#1b7f6c;direction:ltr;text-align:left;position:fixed;bottom:max(20px,env(safe-area-inset-bottom));right:20px;z-index:2147483000;color:#0a0d13}
    .root.left{right:auto;left:20px}
    button{border:0;cursor:pointer;color:inherit;background:none}
    button:focus-visible,a:focus-visible{outline:3px solid #0a0d13;outline-offset:2px}
    .icon{display:grid;place-items:center}.icon svg{width:24px;height:24px}
    .logo{flex:none;display:grid;place-items:center}.logo svg{display:block;width:34px;height:28px}
    .launch{position:relative;display:flex;align-items:center;gap:12px;height:60px;padding:0 22px 0 13px;border-radius:30px;background:#fff;border:1px solid #dfe3e8;box-shadow:0 8px 24px rgba(10,13,19,.24);animation:in .35s ease-out}
    .launch:hover{border-color:var(--c)}
    .launch b,.launch small{display:block;text-align:left;white-space:nowrap}
    .launch b{font-weight:700;font-size:16px;line-height:1.25}.launch small{font-size:13px;color:#4a5162}
    .launch.small{width:60px;padding:0;justify-content:center}.launch.small .say{display:none}
    @keyframes in{from{opacity:0;transform:translateY(12px)}}
    .dot{position:absolute;top:-2px;right:-2px;width:16px;height:16px;border-radius:50%;background:#d92d20;border:2px solid #fff}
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
    footer a{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#5b6273;text-decoration:none}footer a:hover{text-decoration:underline}
    footer .logo svg{width:16px;height:13px}
    .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    @media(max-width:520px){.root.open{inset:0}.root.open .panel{position:fixed;inset:0;width:auto;height:auto;border-radius:0}}
    @media(prefers-reduced-motion:reduce){.typing i,.launch{animation:none}}
    @media print{.root{display:none}}`;

  function start(name) {
    const greeting = `Assalam o Alaikum! ${name} mein khush aamdeed. Kisi product ke bare mein poochein, ya order bhi yahin likh dein.`;
    let last = ''; // when the newest message we have was written
    let loaded = false; // the chat so far is on the page
    let waiting = 0;
    let live = false; // the owner has the chat
    let readAt = 0;
    let activeAt = Date.now();
    const shown = new Set(); // ids of messages on the page: this visitor's own come back when the chat is read again

    // The way in: our logo, and what the chat is for. Somebody who already knows it gets the logo alone; so does a
    // phone after a few seconds, where the text would cover the shop's own buttons.
    const dot = el('span', { class: 'dot', hidden: true });
    const say = el('span', { class: 'say' }, el('b', {}, 'Chat karein'), el('small', {}, 'Sawal poochein, yahin order karein'));
    const launch = el('button', { class: 'launch', type: 'button', onclick: () => toggle(true) }, logo(), say, dot);
    const small = (on) => { launch.classList.toggle('small', on); };
    const unread = (on) => {
      dot.hidden = !on;
      launch.setAttribute('aria-label', `${on ? 'Naya message. ' : ''}Chat karein. Sawal poochein, yahin order karein`);
    };
    unread(false);
    small(!!known());
    if (matchMedia('(max-width:520px)').matches) setTimeout(() => small(true), 8000);
    const log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat', tabindex: '0' });
    const typing = el('div', { class: 'm typing', role: 'status', hidden: true }, el('span', { class: 'sr' }, 'Jawab aa raha hai'), el('i'), el('i'), el('i'));
    const input = el('textarea', { rows: '1', maxlength: '1000', placeholder: 'Apna message likhein', 'aria-label': 'Apna message likhein', enterkeyhint: 'send' });
    const form = el('form', {}, input, el('button', { type: 'submit', 'aria-label': 'Bhejein' }, icon(SEND)));
    // Shown only while an order of this visitor waits for its payment screenshot: the server says when.
    const photo = el('input', { type: 'file', accept: 'image/*', id: 'photo', class: 'sr' });
    const proofText = el('span', {});
    const proof = el('div', { class: 'proof', hidden: true }, photo, el('label', { for: 'photo' }, icon(PHOTO), proofText));
    const panel = el('section', { class: 'panel', role: 'dialog', 'aria-label': `${name} chat`, hidden: true },
      el('header', {}, el('div', {}, el('b', {}, name), el('small', {}, 'Automatic assistant')),
        el('button', { type: 'button', 'aria-label': 'Chat band karein', onclick: () => toggle(false) }, icon(CLOSE))),
      log, proof, form,
      el('footer', {}, el('a', { href: 'https://www.sahulatcart.com', target: '_blank', rel: 'noopener' }, logo(), 'Powered by Sahulatcart')));
    const root = el('div', { class: `root${tag.dataset.side === 'left' ? ' left' : ''}` }, panel, launch);
    const host = document.createElement('sahulatcart-chat');
    host.style.cssText = 'all:initial!important'; // a page rule on the element itself would beat :host
    const shadow = host.attachShadow({ mode: 'open' });
    try { // a site that forbids inline styles allows this
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch { shadow.append(el('style', {}, CSS)); } // older browsers
    shadow.append(root);
    // Beside <body>, not in it: a theme that moves the whole body (sliding menus) would move the button with it.
    const attach = () => { if (!host.isConnected) document.documentElement.append(host); };
    attach();

    const isOpen = () => !panel.hidden;
    const toBottom = () => { log.scrollTop = log.scrollHeight; };
    // A lower window (a keyboard, a turned phone) must not hide the newest line from somebody who was reading it.
    let low = true;
    log.addEventListener('scroll', () => { low = log.scrollHeight - log.scrollTop - log.clientHeight < 60; });
    if (window.ResizeObserver) new ResizeObserver(() => { if (low) toBottom(); }).observe(log);
    let place = typing; // new lines go above this; older ones above what the visitor wrote before they had loaded
    const bubble = (node) => { log.insertBefore(node, place); toBottom(); return node; };
    const seen = () => { if (last) kept(`${key}-seen`, last); };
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
      if (isOpen()) seen();
      else if (m.at && m.at > (kept(`${key}-seen`) || '')) unread(true); // also on the next page: they have not read it yet
    }

    function take(r) {
      live = r.live;
      if (r.proof !== undefined) { proof.hidden = !r.proof; proofText.textContent = `Order ${r.proof} ki payment ka screenshot bhejein`; }
      readAt = Date.now();
      if (r.messages.length) activeAt = readAt;
      r.messages.forEach(draw);
    }

    let firstMine = null; // the first thing written while the chat so far was not on the page yet
    /** The chat so far, once. */
    async function history() {
      if (loaded || !known()) return;
      const r = await call('/messages');
      place = firstMine || typing;
      try { take(r); } finally { place = typing; }
      loaded = true;
    }

    let line = Promise.resolve(); // messages go out one after another, in the order they were written
    const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); // no randomUUID on a page without https
    function send(text, buttonId) {
      log.querySelector('.quick')?.remove();
      deliver('/messages', { text, buttonId, seen: last || undefined }, el('div', { class: 'm me' }, text));
    }
    function deliver(path, body, mine) {
      const id = newId();
      if (secret()) loaded = true; // a new visitor has nothing to load
      activeAt = Date.now();
      shown.add(id);
      bubble(mine);
      if (!loaded) firstMine = firstMine || mine;
      const attempt = () => {
        waiting += 1;
        typing.hidden = false;
        toBottom();
        line = line.then(async () => {
          const retry = () => {
            const then = shown.size;
            const again = el('button', { class: 'failed', type: 'button', onclick: () => {
              again.remove();
              input.focus();
              // More has been said since: an old "haan" must not answer the newest question unseen. It goes into the box, to be sent on purpose.
              if (shown.size !== then && body.text && !body.buttonId) input.value = body.text;
              else attempt();
            } }, 'Message nahi gaya. Dobara bhejein');
            mine.after(again); // with the message it belongs to
            toBottom();
          };
          try {
            await history();
            const r = await call(path, { method: 'POST', body: JSON.stringify({ id, after: last || undefined, ...body }) });
            take(r);
            if (r.again) retry(); // too fast: not taken
          } catch (e) {
            if (e.status === 403) draw({ from: 'shop', text: 'Ye chat abhi band hai. Baraye meharbani shop se phone ya WhatsApp par rabta karein.' });
            else retry();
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
      const img = window.createImageBitmap ? await createImageBitmap(file) : await new Promise((done, fail) => { // iPhones before iOS 15
        const i = new Image();
        i.onload = () => done(i);
        i.onerror = fail;
        i.src = URL.createObjectURL(file);
      });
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
        input.focus();
        deliver('/proof', { image: url.slice(url.indexOf(',') + 1) }, el('div', { class: 'm me pic' }, el('img', { src: url, alt: 'Payment ka screenshot', onload: toBottom })));
      } catch {
        draw({ from: 'shop', text: 'Ye tasveer khul nahi saki. Payment ka screenshot dobara chunein.' });
      }
    });

    /** Also how the shop owner's own replies arrive. */
    async function refresh() {
      if (!known() || waiting) return;
      readAt = Date.now();
      try {
        if (loaded) take(await call(`/messages${last ? `?after=${encodeURIComponent(last)}` : ''}`));
        else await history();
      } catch { /* asked again at the next tick */ }
    }

    function toggle(open) {
      panel.hidden = !open;
      launch.hidden = open;
      root.classList.toggle('open', open);
      activeAt = Date.now();
      small(true);
      if (open) { unread(false); seen(); toBottom(); input.focus(); refresh(); } else launch.focus();
    }

    const submit = () => {
      const text = input.value.trim();
      input.value = '';
      input.style.height = '';
      input.focus();
      if (text) send(text);
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    input.addEventListener('input', () => { activeAt = Date.now(); input.style.height = '44px'; input.style.height = `${Math.min(input.scrollHeight + 2, 120)}px`; input.style.overflowY = input.scrollHeight > 118 ? 'auto' : ''; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
    // The shop's page may have its own shortcuts: typing here must not trigger them.
    for (const type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, (e) => e.stopPropagation());
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) toggle(false); });
    setInterval(() => {
      attach(); // some sites swap the whole page without loading a new one
      const quiet = Date.now() - activeAt;
      if (document.hidden || quiet > STOP_MS) return;
      const soon = quiet < QUIET_MS;
      const every = isOpen() ? (soon ? (live ? TICK_MS : SLOW_MS) : (live ? SLOW_MS : SLOWEST_MS)) : (live ? SLOW_MS : SLOWEST_MS);
      if (Date.now() - readAt >= every - 100) refresh();
    }, TICK_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - readAt >= TICK_MS) { activeAt = Date.now(); refresh(); } });

    log.append(typing);
    draw({ from: 'shop', text: greeting });
    refresh();
  }

  call('').then(({ name }) => {
    if (document.body) start(name);
    else addEventListener('DOMContentLoaded', () => start(name));
  }).catch(() => { /* chat switched off, wrong website or server down: no icon */ });
})();
