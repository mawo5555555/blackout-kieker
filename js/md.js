/* Blackout-Kieker · sehr kleiner Markdown-Leser für ANALYSE.md (Überschriften, Listen, Tabellen, Zitate,
 * fett/kursiv, Links). Hebt „(unbestätigt)“, „Widerspruch“ und „eigene Einordnung“ farbig hervor. */
import { esc } from './util.js';

function inline(t) {
  let s = esc(t);
  s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\(unbestätigt([^)]*)\)/g, '<span class="m-unbest">(unbestätigt$1)</span>');
  s = s.replace(/(Widerspruch[^:]*:)/g, '<span class="m-wider">$1</span>');
  s = s.replace(/([Ee]igene (qualitative )?Einordnung)/g, '<span class="m-eigen">$1</span>');
  s = s.replace(/\[(\d+)\]/g, '<sup>[$1]</sup>');
  return s;
}

export function markdown(text) {
  const zeilen = text.replace(/\r/g, '').split('\n'); let html = '', i = 0, id = 0;
  while (i < zeilen.length) {
    const z = zeilen[i];
    if (!z.trim()) { i++; continue; }
    let m;
    if ((m = z.match(/^(#{1,6})\s+(.*)/))) { const n = m[1].length; html += `<h${n + 1} id="a${id++}">${inline(m[2])}</h${n + 1}>`; i++; continue; }
    if (/^---+\s*$/.test(z)) { html += '<hr>'; i++; continue; }
    if (z.startsWith('>')) { const b = []; while (i < zeilen.length && zeilen[i].startsWith('>')) b.push(zeilen[i++].replace(/^>\s?/, '')); html += `<blockquote>${b.filter((x) => x.trim()).map((x) => `<p>${inline(x)}</p>`).join('')}</blockquote>`; continue; }
    if (z.trim().startsWith('|')) {
      const rows = []; while (i < zeilen.length && zeilen[i].trim().startsWith('|')) rows.push(zeilen[i++]);
      const zellen = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const kopf = zellen(rows[0]); const rumpf = rows.slice(2).map(zellen);
      html += `<div class="tabelle"><table><thead><tr>${kopf.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rumpf.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(z)) {
      const geordnet = /^\s*\d+\./.test(z); let s = geordnet ? '<ol>' : '<ul>';
      while (i < zeilen.length && /^\s*([-*]|\d+\.)\s+/.test(zeilen[i])) {
        const tief = /^\s{2,}/.test(zeilen[i]); const t = zeilen[i].replace(/^\s*([-*]|\d+\.)\s+/, '');
        s += `<li${tief ? ' class="tief"' : ''}>${inline(t)}</li>`; i++;
      }
      html += s + (geordnet ? '</ol>' : '</ul>'); continue;
    }
    const p = []; while (i < zeilen.length && zeilen[i].trim() && !/^(#|>|\||---|\s*([-*]|\d+\.)\s)/.test(zeilen[i])) p.push(zeilen[i++]);
    if (!p.length) p.push(zeilen[i++]);
    html += `<p>${inline(p.join(' '))}</p>`;
  }
  return html;
}
