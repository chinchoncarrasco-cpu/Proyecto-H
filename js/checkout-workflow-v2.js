/* Shared checkout rules. Pure functions; no network, timers or application events. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HAIKU_CHECKOUT_WORKFLOW_V2 = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const reviewVersion = 5;
  const sectors = [
    { id: 'cocina', label: 'COCINA', title: 'Cocina', points: 'Bowls · Copa de vino · Copa flauta · Llave de gas · Refri · Piso', supplies: ['sal', 'aceite', 'te', 'cafe', 'te_hierbas', 'azucar', 'servilletas'] },
    { id: 'bano', label: 'BAÑO', title: 'Baño', points: 'Secador · Calefactor · Toallas · Piso', supplies: ['amenities'] },
    { id: 'living', label: 'LIVING / CAMA', title: 'Living', points: 'Manilla · Cama / Debajo · Controles · Cajones / Clóset · AC · TV · Ventanales / Cortinas · Piso', supplies: ['lena', 'diario'] },
    { id: 'terraza', label: 'TERRAZA', title: 'Terraza', points: 'Atizador · Escobillón / Pala · Mesa / Sillas · Cojines · Piso', supplies: ['carbon'] },
  ];
  const supplies = [
    ['sal', 'Sal', 'cocina'], ['aceite', 'Aceite', 'cocina'], ['te', 'Té', 'cocina', true],
    ['cafe', 'Café', 'cocina', true], ['te_hierbas', 'Té hierbas', 'cocina', true],
    ['azucar', 'Azúcar', 'cocina'], ['servilletas', 'Servilletas', 'cocina'],
    ['champu', 'Champú', 'bano', true], ['jabon', 'Jabón', 'bano', true], ['balsamo', 'Bálsamo', 'bano', true],
    ['lena', 'Leña', 'living'], ['diario', 'Diario', 'living'], ['carbon', 'Carbón', 'terraza'],
  ].map(([id, label, area, countable]) => ({ id, label, area, countable: Boolean(countable) }));
  const usageItems = [
    { id: 'salamandra', checkId: 'uso_salamandra', label: 'Salamandra', area: 'living' },
    { id: 'fogon', checkId: 'uso_fogon', label: 'Fogón', area: 'terraza' },
  ];
  const amenities = ['champu', 'jabon', 'balsamo'];
  const reviewPoints = {
    cocina: [['gas', 'Llave de gas'], ['refri', 'Refri'], ['piso', 'Piso']],
    bano: [['secador', 'Secador'], ['calefactor', 'Calefactor'], ['toallas', 'Toallas'], ['piso', 'Piso']],
    living: [['manilla', 'Manilla'], ['cama', 'Cama / Debajo'], ['controles', 'Controles'], ['cajones', 'Cajones / Clóset'], ['ac', 'AC'], ['tv', 'TV'], ['ventanales', 'Ventanales / Cortinas'], ['piso', 'Piso']],
    terraza: [['atizador', 'Atizador'], ['escobillon', 'Escobillón / Pala'], ['mesa', 'Mesa / Sillas'], ['cojines', 'Cojines'], ['piso', 'Piso']],
  };
  const points = Object.entries(reviewPoints).flatMap(([area, items]) => items.map(([id, label]) => ({ id: area + '_' + id, area, label })));
  const asInventory = ([id, label, singular, plural]) => ({ id, label, singular, plural, area: 'cocina' });
  const requiredInventory = [
    ['bowls', 'Bowls', 'bowl', 'bowls'],
    ['copas_vino', 'Copa de vino', 'copa de vino', 'copas de vino'],
    ['copas_flauta', 'Copa flauta', 'copa flauta', 'copas flauta'],
  ].map(asInventory);
  const tableware = [
    ['platos', 'Platos', 'plato', 'platos'], ['tazas', 'Tazas', 'taza', 'tazas'], ['vasos', 'Vasos', 'vaso', 'vasos'],
    ['tenedores', 'Tenedores', 'tenedor', 'tenedores'], ['cuchillos', 'Cuchillos', 'cuchillo', 'cuchillos'],
    ['cucharas_grandes', 'Cucharas grandes', 'cuchara grande', 'cucharas grandes'], ['cucharas_chicas', 'Cucharas chicas', 'cuchara chica', 'cucharas chicas'],
  ].map(asInventory);
  const inventory = [...requiredInventory, ...tableware];
  // CAB 10 is Mini Loft (2 places); CAB 11 is Maxi Loft (4).
  function inventoryExpected(cabin, itemId) {
    const n = Number(cabin);
    if (!Number.isInteger(n) || n < 1 || n > 11) return null;
    // CAB 7–9 are the Dos Ambientes cabins.
    if (itemId === 'bowls') return n >= 7 && n <= 9 ? 3 : 2;
    return n >= 1 && n <= 6 ? 3 : n >= 7 && n <= 9 ? 5 : n === 10 ? 2 : n === 11 ? 4 : null;
  }
  function inventoryMissing(row) {
    return inventory.flatMap(item => {
      const count = row.conteos?.[item.id];
      if (!count || !units(count.encontrados) || !units(count.esperados, 1)) return [];
      const missing = Math.max(0, count.esperados - count.encontrados);
      return missing ? [{ ...item, missing }] : [];
    });
  }
  function inventoryNote(row) {
    const missing = inventoryMissing(row), labels = missing.map(i => i.missing + ' ' + (i.missing === 1 ? i.singular : i.plural));
    if (!labels.length) return '';
    const total = missing.reduce((sum, item) => sum + item.missing, 0);
    return (total === 1 ? 'Falta ' : 'Faltan ') + (labels.length === 1 ? labels[0] : labels.slice(0, -1).join(', ') + ' y ' + labels.at(-1)) + '.';
  }
  function sectorProgress(row, area) {
    const items = points.filter(p => p.area === area);
    const counted = area === 'cocina' ? requiredInventory.filter(i => row.conteos?.[i.id] !== undefined).length : 0;
    const checked = items.filter(p => row.chequeados?.includes(p.id)).length + counted;
    const total = items.length + (area === 'cocina' ? requiredInventory.length : 0);
    const legacy = checked < total && (row.recorrido_version ?? 2) < reviewVersion &&
      row.revision_estado === 'revisada' && Boolean(row.chequeados?.includes(area));
    return { checked, total, complete: checked === total || legacy, legacy, missing: area === 'cocina' ? inventoryMissing(row).reduce((sum, item) => sum + item.missing, 0) : 0 };
  }
  function syncSectors(row) {
    const checked = new Set(row.chequeados || []);
    for (const sector of sectors) { if (sectorProgress(row, sector.id).complete) checked.add(sector.id); else checked.delete(sector.id); }
    return { ...row, chequeados: [...checked] };
  }
  const turquoiseTowels = { id: 'toallas_turquesas', label: 'Toallas turquesas', area: 'bano', matches: /^toallas? turque[sz]as?$/ };
  const towelLoans = [
    { id: 'toallas_azules', label: 'Toallas azules', countLabel: 'Azules', area: 'bano', matches: /^toallas? azul(?:es)?$/ },
    { id: 'toallas_mano', label: 'Toallas de mano', countLabel: 'Mano', area: 'bano', matches: /^toallas? (?:de |para )?manos?$/ },
    { id: 'toallas_pie', label: 'Toallas de pie', countLabel: 'Pie', area: 'bano', matches: /^toallas? (?:de |para )?pies?$/ },
    { id: 'toallas_cuerpo', label: 'Toallas de cuerpo', countLabel: 'Cuerpo', area: 'bano', matches: /^toallas? (?:de |para )?cuerpo$/ },
  ];
  const catalog = [
    ['sacacorchos', 'Sacacorcho', 'cocina', 'sacacorchos?'],
    ['cenicero', 'Cenicero', 'cocina', 'ceniceros?'],
    ['asado', 'Asado', 'terraza', '(?:articulos?|utensilios?|implementos?|kit|set)(?:\\s+(?:de|para))?\\s+asado|(?:pinzas?|tenazas?)\\s+(?:de|para)\\s+asado'],
    ['batas', 'Batas', 'bano', 'batas?'],
    ['juegos_mesa', 'Juegos de mesa', 'living', 'juegos?(?:\\s+de)?\\s+mesa'],
    ['sal_mar', 'Sal de mar', 'cocina', 'sal\\s+(?:de\\s+)?mar'],
    ['vasos', 'Vasos', 'cocina', 'vasos?'],
    ['paraguas', 'Paraguas', 'living', 'paraguas'],
    ['trapero', 'Trapero', 'living', 'traperos?'],
  ].map(([id, label, area, pattern]) => ({ id, label, area, pattern })).concat(turquoiseTowels, towelLoans);
  const observationTypes = [{ id: 'dano', label: 'Daño' }, { id: 'faltante', label: 'Faltante' }, { id: 'olvido', label: 'Olvido' }, { id: 'mantencion', label: 'Mantención' }];
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  function catalogLoan(text) {
    const label = normalize(text);
    return catalog.find(item => normalize(item.label) === label || item.matches?.test(label));
  }
  const existingLoan = (loans, item) => loans.find(loan => loan.id === item.id)
    || (item.matches ? loans.find(loan => item.matches.test(normalize(loan.label))) : undefined);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
  const safeId = id => typeof id === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(id) && !['constructor', 'prototype', '__proto__'].includes(id);
  const units = (value, min = 0) => Number.isInteger(value) && value >= min && value <= 99;
  const words = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
  function detectLoans(notes) {
    const found = new Map();
    for (const note of notes || []) {
      for (const raw of normalize(typeof note === 'string' ? note : note.text || note.texto).split(/[;,\n.]+/)) {
        if (/\b(?:no\s+(?:(?:se\s+)?(?:presto|prestaron|entrego|entregaron|dejar|entregar)|hay|llevar)|sin\s+(?:batas?|prestamos?))\b/.test(raw)) continue;
        for (const item of catalog) {
          if (!item.pattern) continue;
          // Glassware only becomes a loan when an actual lending action is stated.
          if (item.id === 'vasos' && !/\b(?:prest|entreg|dejar|adicional|extra)/.test(raw)) continue;
          const match = new RegExp('\\b(?:' + item.pattern + ')\\b').exec(raw);
          if (!match) continue;
          const before = raw.slice(0, match.index).match(/(?:^|\s)(\d{1,2}|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s*(?:x\s*)?$/);
          const after = raw.slice(match.index + match[0].length).match(/^\s*(?:[:x=]\s*|\(\s*)(\d{1,2})(?:\b|\))/);
          const token = before?.[1] || after?.[1];
          const quantity = token ? (words[token] || Number(token)) : null;
          const old = found.get(item.id);
          // Repeated summary notes describe the same loan; never add them together.
          found.set(item.id, { id: item.id, label: item.label, area: item.area, cantidad: old && old.cantidad !== quantity ? null : units(quantity, 1) ? quantity : null, devueltos: 0, origen: 'notas', descartado: false });
        }
      }
    }
    return [...found.values()];
  }
  function loansFor(notes, stored = {}, recovered = []) {
    const result = new Map(detectLoans(notes).map(item => [item.id, item]));
    for (const [id, value] of Object.entries(stored || {})) {
      if (safeId(id) && value && typeof value === 'object') result.set(id, { ...result.get(id), ...value, id });
    }
    return [...result.values()].filter(item => !item.descartado).map(item => ({ ...item,
      devueltos: Math.min(item.cantidad || 0, Number.isInteger(item.devueltos) ? item.devueltos : recovered.includes(item.id) ? item.cantidad || 0 : 0),
    }));
  }
  function loanSummary(loans) {
    return { total: loans.reduce((n, i) => n + (i.cantidad || 0), 0), returned: loans.reduce((n, i) => n + (i.devueltos || 0), 0),
      unknown: loans.filter(i => i.cantidad === null).length, pending: loans.filter(i => i.cantidad === null || i.devueltos < i.cantidad) };
  }
  function replenishmentLabel(id, quantities) {
    if (id === 'amenities') { const q = amenities.reduce((sum, key) => sum + (quantities[key] || 0), 0); return 'Amenities' + (q ? ' · ' + q + ' un.' : ''); }
    const item = supplies.find(s => s.id === id); return item ? item.label + (item.countable && quantities[id] ? ' · ' + quantities[id] : '') : '';
  }
  function selectedSupply(id, quantities) { return id === 'amenities' ? amenities.some(k => quantities[k] > 0) : quantities[id] > 0; }
  const headings = { cocina: '🍳 COCINA', bano: '🚿 BAÑO', living: '🛏️ LIVING/CAMA', terraza: '🌄 TERRAZA', general: 'OBSERVACIONES' };
  const bullet = text => '- ' + String(text).trim().replace(/\r\n?/g, '\n').replace(/\n/g, '\n  ');
  function housekeepingMessage(cabin, row, loans) {
    const sections = ['CAB ' + cabin + ' · Checked Out; Favor reponer'];
    const borrowed = loans || loansFor(row.notas_prestamos || [], row.prestamos || {}, row.recuperados || []);
    const notes = [];
    for (const sector of sectors) {
      const items = [];
      const usage = usageItems.find(item => item.area === sector.id);
      if (usage) items.push(((row.chequeados || []).includes(usage.checkId) ? 'Usaron ' : 'No usaron ') + usage.label);
      for (const supply of supplies.filter(item => item.area === sector.id && row.reposiciones?.[item.id] > 0)) {
        const label = supply.id === 'lena' || supply.id === 'diario' ? 'Reponer ' + supply.label.toLowerCase() : supply.label;
        items.push(label + (supply.countable ? ' x' + row.reposiciones[supply.id] : ''));
      }
      if (items.length) sections.push('*' + headings[sector.id] + '*\n' + items.join(' · '));
      const note = row.detalles?.[sector.id], noteLines = [];
      if (sector.id === 'cocina' && inventoryNote(row)) noteLines.push(inventoryNote(row));
      if (note?.texto?.trim()) noteLines.push(note.texto.trim().replace(/\r\n?/g, '\n'));
      if (note?.foto_path) noteLines.push('📷 Foto en Haku.');
      if (noteLines.length) notes.push(sector.title + ': ' + noteLines.join('\n').replace(/\n/g, '\n  '));
    }
    const activeLoans = borrowed.filter(item => !item.descartado);
    if (activeLoans.length) sections.push('*🤝 Recuperados:*\n' + activeLoans.map(item => bullet(item.label + (item.cantidad > 1 ? ' x' + item.cantidad : ''))).join('\n'));
    if (notes.length) sections.push('*📝 Nota:*\n' + notes.join('\n'));
    return sections.join('\n\n');
  }
  function maintenanceMessage(cabin, row) {
    const sections = ['@Mantención', 'CAB ' + cabin + ' · Mantención'];
    for (const area of [...sectors.map(item => item.id), null]) {
      const observations = Object.values(row.observaciones || {}).filter(item => item.tipo === 'mantencion' && (item.area || null) === area);
      if (!observations.length) continue;
      const lines = [];
      for (const item of observations) {
        if (item.texto?.trim()) lines.push(bullet(item.texto));
        if (item.foto_path) lines.push(bullet('Evidencia fotográfica registrada en Haku.'));
      }
      sections.push('*' + headings[area || 'general'] + '*\n' + lines.join('\n'));
    }
    return sections.join('\n\n');
  }
  function reviewStatus(row) { return row.revision_estado || 'pendiente'; }
  function validateMutation(field, value) {
    if (field === 'punto') {
      if (!value || !points.some(p => p.id === value.id) || typeof value.checked !== 'boolean') throw new Error('Punto de revisión no válido.');
    } else if (field === 'conteo') {
      if (!value || !inventory.some(i => i.id === value.id) || (value.encontrados !== null && (!units(value.encontrados) || !units(value.esperados, 1)))) throw new Error('Cantidad encontrada no válida.');
    } else if (field === 'detalle' || field === 'detalle_foto') {
      if (!value || !sectors.some(s => s.id === value.id) || (field === 'detalle' ? typeof value.texto !== 'string' || value.texto.length > 1000 : value.foto_path !== null && typeof value.foto_path !== 'string')) throw new Error('Nota de área no válida.');
    } else if (field === 'reposicion') {
      const values = value?.items;
      if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length || Object.keys(values).length > 3
        || Object.entries(values).some(([id, q]) => !supplies.some(s => s.id === id) || !units(q) || (!supplies.find(s => s.id === id).countable && q > 1))) throw new Error('Cantidad de reposición no válida.');
    } else if (field === 'prestamo') {
      if (!value || !safeId(value.id) || (value.descartado !== true && (!units(value.cantidad, 1) || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 80 || !sectors.some(s => s.id === value.area) || !['manual', 'notas'].includes(value.origen)))) throw new Error('Préstamo no válido.');
    } else if (field === 'devolucion') {
      if (!value || !safeId(value.id) || !units(value.cantidad) || !units(value.total, 1) || value.cantidad > value.total || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 80 || !sectors.some(s => s.id === value.area) || !['manual', 'notas'].includes(value.origen)) throw new Error('Cantidad devuelta no válida.');
    } else if (field === 'observacion') {
      if (!value || !safeId(value.id) || (value.borrar !== true && (!observationTypes.some(t => t.id === value.tipo) || (value.area !== null && !sectors.some(s => s.id === value.area)) || typeof value.texto !== 'string' || value.texto.length > 1000 || (!value.texto.trim() && !value.foto_path) || (value.foto_path !== null && typeof value.foto_path !== 'string')))) throw new Error('Escribe una nota o adjunta una foto.');
    } else if (field === 'revision_estado' && !['en_revision', 'revisada', 'pendiente'].includes(value)) throw new Error('Estado de revisión no válido.');
  }
  function patchWorkflow(row, field, value) {
    if (field === 'punto') {
      const checked = new Set(row.chequeados || []);
      if (value.checked) checked.add(value.id); else checked.delete(value.id);
      return syncSectors({ ...row, recorrido_version: Math.max(reviewVersion, row.recorrido_version ?? 2), chequeados: [...checked] });
    }
    if (field === 'conteo') {
      const conteos = { ...row.conteos };
      if (value.encontrados === null) delete conteos[value.id];
      else conteos[value.id] = { encontrados: value.encontrados, esperados: value.esperados };
      const version = Math.max(reviewVersion, row.recorrido_version ?? 2);
      return syncSectors({ ...row, recorrido_version: version, conteos });
    }
    if (field === 'detalle' || field === 'detalle_foto') {
      const next = { ...row.detalles }, entry = { texto: '', foto_path: null, ...next[value.id], ...(field === 'detalle' ? { texto: value.texto } : { foto_path: value.foto_path }) };
      if (entry.texto.trim() || entry.foto_path) next[value.id] = entry; else delete next[value.id];
      return { ...row, detalles: next };
    }
    if (field === 'reposicion') { const next = { ...row.reposiciones }; for (const [id, q] of Object.entries(value.items)) { if (q) next[id] = q; else delete next[id]; } return { ...row, reposiciones: next }; }
    if (field === 'revision_estado') return { ...row, revision_estado: value };
    if (field === 'observacion') { const next = { ...row.observaciones }; if (value.borrar) delete next[value.id]; else next[value.id] = { ...value }; return { ...row, observaciones: next }; }
    const next = { ...row.prestamos }, existing = own(next, value.id) ? next[value.id] : null;
    if (field === 'prestamo') next[value.id] = value.descartado ? { ...existing, descartado: true } : { ...existing, ...value, descartado: false, devueltos: Math.min(existing?.devueltos || 0, value.cantidad) };
    if (field === 'devolucion') next[value.id] = { label: value.label, area: value.area, cantidad: existing?.cantidad || value.total, origen: existing?.origen || value.origen, ...existing, devueltos: value.cantidad };
    return { ...row, prestamos: next };
  }
  return { reviewVersion, sectors, points, requiredInventory, tableware, inventory, inventoryExpected, inventoryMissing, inventoryNote, sectorProgress, usageItems, supplies, amenities, catalog, turquoiseTowels, towelLoans, catalogLoan, existingLoan, observationTypes, normalize, safeId, units, detectLoans, loansFor, loanSummary, replenishmentLabel, selectedSupply, housekeepingMessage, maintenanceMessage, reviewStatus, validateMutation, patchWorkflow };
});
