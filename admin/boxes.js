/* Boxes: grilla diaria y reservas sin choques, dentro del horario del centro.
   Las reglas viven en la base de datos (reservas_box); aquí solo se muestran y se explican los rechazos. */
{
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const fechaLarga = d => `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
  // Horario del centro: primera sesión 09:00; última sesión lunes a viernes 20:00 y sábado 14:00; domingo cerrado (también en la base de datos)
  const DESDE = 9;
  const cierre = f => { const d = new Date(`${f}T12:00`).getDay(); return d === 0 ? null : d === 6 ? 15 : 21; };
  let HASTA = 21;
  // Todas las sesiones duran 1 hora (regla también en la base de datos: sesion_de_una_hora)
  const sb = () => window.PSsb;

  let boxes = [], todosBoxes = [], profs = [], pacientes = [], reservas = [];
  let fecha = iso(new Date());
  let ctx = null;                          // contexto del formulario (cita a la que se asigna box)

  const parseRango = r => {
    const m = String(r).match(/[\[(]"?([^",]+)"?,"?([^"\])]+)"?[\])]/);
    const fix = s => new Date(s.trim().replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
    return m ? [fix(m[1]), fix(m[2])] : [null, null];
  };
  const rango = (a, b) => `[${a.toISOString()},${b.toISOString()})`;

  const ERR = [
    ['box_sin_choque', 'Ese box ya está ocupado a esa hora.'],
    ['profesional_sin_choque', 'El profesional ya tiene otra sesión a esa hora.'],
    ['paciente_sin_choque', 'El paciente ya tiene otra sesión a esa hora.'],
    ['CENTRO_CERRADO', 'El centro no atiende los domingos.'],
    ['FUERA_HORARIO_CENTRO', 'Fuera del horario del centro: las sesiones parten entre 9:00 y 20:00 de lunes a viernes, y entre 9:00 y 14:00 el sábado.'],
    ['sesion_de_una_hora', 'Las sesiones duran 1 hora.'],
    ['BOX_INACTIVO', 'Ese box está desactivado.'],
    ['reservas_box_cita_activa', 'Esta cita ya tiene un box asignado.']
  ];
  const explicar = e => (ERR.find(([k]) => (e?.message || '').includes(k)) || [, 'No se pudo guardar la reserva.'])[1];

  /* ── Datos ── */
  const cargarBase = async () => {
    const [b, p, pa] = await Promise.all([
      sb().from('boxes').select('*').order('orden').order('nombre'),
      sb().from('profesionales').select('*').order('nombre'),
      sb().from('pacientes').select('id,nombre,telefono,correo').order('nombre').limit(1000)
    ]);
    todosBoxes = b.data || [];
    boxes = todosBoxes.filter(x => x.activo);
    profs = p.data || [];
    pacientes = pa.data || [];
  };

  const cargarDia = async () => {
    const a = new Date(`${fecha}T00:00`), z = new Date(a); z.setDate(z.getDate() + 1);
    const { data, error } = await sb().from('reservas_box')
      .select('id, horario, estado, serie_id, cita_id, nota, box_id, boxes(nombre), profesionales(nombre), pacientes(nombre, telefono)')
      .eq('estado', 'activa').filter('horario', 'ov', rango(a, z));
    if (error) { $('#bxGrid').innerHTML = '<p class="err" style="padding:14px">No se pudieron cargar las reservas. Aprieta Actualizar.</p>'; return false; }
    reservas = (data || []).map(r => { const [ini, fin] = parseRango(r.horario); return { ...r, ini, fin }; });
    return true;
  };

  /* ── Grilla ── */
  const fila = d => Math.round(((d.getHours() + d.getMinutes() / 60) - DESDE) * 4) + 2;  // 15 min por fila

  const renderGrid = () => {
    const g = $('#bxGrid');
    const c = cierre(fecha);
    if (!c) { g.style.gridTemplateColumns = '1fr'; g.style.gridTemplateRows = 'auto'; g.innerHTML = '<p class="empty" style="padding:14px">El centro está cerrado los domingos.</p>'; return; }
    HASTA = c;
    if (!boxes.length) { g.innerHTML = '<p class="empty" style="padding:14px">Agrega un box más abajo para empezar.</p>'; g.style.gridTemplateColumns = '1fr'; return; }
    g.style.gridTemplateColumns = `64px repeat(${boxes.length}, minmax(130px, 1fr))`;
    g.style.gridTemplateRows = `auto repeat(${(HASTA - DESDE) * 4}, 15px)`;
    let h = '<div class="bx-h" style="grid-column:1;border-left:0"></div>';
    boxes.forEach((b, j) => {
      h += `<div class="bx-h" style="grid-column:${j + 2};grid-row:1">${esc(b.nombre)}</div>`;
    });
    for (let i = 0; i < (HASTA - DESDE) * 2; i++) {
      const hh = `${String(DESDE + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
      const r = 2 + i * 2;
      h += `<div class="bx-t" style="grid-column:1;grid-row:${r}/span 2">${hh}</div>`;
      boxes.forEach((b, j) => {
        h += `<button type="button" class="bx-c" style="grid-column:${j + 2};grid-row:${r}/span 2" data-box="${b.id}" data-h="${hh}" aria-label="Reservar ${esc(b.nombre)} a las ${hh}"></button>`;
      });
    }
    reservas.forEach(r => {
      const j = boxes.findIndex(b => b.id === r.box_id);
      if (j < 0 || !r.ini) return;
      const a = Math.max(2, fila(r.ini)), z = Math.min(2 + (HASTA - DESDE) * 4, fila(r.fin));
      if (z <= a) return;
      h += `<button type="button" class="bx-r" style="grid-column:${j + 2};grid-row:${a}/${z}" data-res="${r.id}">
        <b>${hhmm(r.ini)} a ${hhmm(r.fin)}</b>${esc(r.pacientes?.nombre)}<br>${esc(r.profesionales?.nombre)}</button>`;
    });
    g.innerHTML = h;
  };

  const renderCfg = () => {
    $('#cfgBoxes').innerHTML = todosBoxes.map(b => `<div class="row"><div><b>${esc(b.nombre)}</b>${b.activo ? '' : '<div class="note">Desactivado</div>'}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-ghost sm" type="button" data-bact="${b.id}">${b.activo ? 'Desactivar' : 'Activar'}</button></div></div>`).join('') || '<p class="empty">Aún no hay boxes.</p>';
    $('#cfgProfs').innerHTML = profs.map(p => `<div class="row"><div><b>${esc(p.nombre)}</b>${p.activo ? '' : '<div class="note">Desactivado</div>'}</div>
      <button class="btn btn-ghost sm" type="button" data-pact="${p.id}">${p.activo ? 'Desactivar' : 'Activar'}</button></div>`).join('') || '<p class="empty">Aún no hay profesionales.</p>';
  };

  const refrescar = async () => {
    await cargarBase();
    $('#bxFecha').value = fecha;
    if (await cargarDia()) renderGrid();
    renderCfg();
  };

  /* ── Formulario de reserva ── */
  const pacientePorNombre = n => pacientes.find(p => p.nombre.trim().toLowerCase() === n.trim().toLowerCase());

  const opcionesBox = (preferido) => {
    $('#resBox').innerHTML = (boxes.length > 1 ? '<option value="auto">Asignar el primero libre</option>' : '') +
      boxes.map(b => `<option value="${b.id}">${esc(b.nombre)}</option>`).join('') ||
      '<option value="">No hay boxes activos</option>';
    if (preferido && boxes.some(b => b.id === preferido)) $('#resBox').value = String(preferido);
  };

  const sincronizarPaciente = () => {
    const p = pacientePorNombre($('#resPac').value);
    $('#resNuevo').hidden = !!p;
  };

  const abrir = ({ fecha: f, hora, boxId, cita } = {}) => {
    ctx = cita ? { cita } : null;
    const activos = profs.filter(p => p.activo);
    $('#resProf').innerHTML = activos.map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('') || '<option value="">Agrega un profesional primero</option>';
    $('#resPacList').innerHTML = pacientes.map(p => `<option value="${esc(p.nombre)}"></option>`).join('');
    $('#resT').textContent = cita ? 'Asignar box a la cita' : 'Reservar box';
    $('#resMsg').textContent = ''; $('#resMsg').className = 'msg';
    $('#resRep').value = '1'; $('#resRep').disabled = !!cita;
    if (cita) {
      const d = new Date(cita.inicio);
      $('#resPac').value = cita.nombre; $('#resTel').value = cita.telefono || ''; $('#resCorreo').value = cita.correo || '';
      $('#resFecha').value = iso(d); $('#resHora').value = hhmm(d);
      $('#resNuevo').hidden = !!pacientePorNombre(cita.nombre);
    } else {
      $('#resPac').value = ''; $('#resTel').value = ''; $('#resCorreo').value = '';
      $('#resFecha').value = f || fecha; $('#resHora').value = hora || '10:00';
      $('#resNuevo').hidden = false;
    }
    opcionesBox(boxId);
    $('#dlgBox').showModal();
  };

  const obtenerPaciente = async () => {
    const nombre = $('#resPac').value.trim();
    const p = pacientePorNombre(nombre);
    if (p) return p;
    const { data, error } = await sb().from('pacientes').insert({
      nombre, telefono: $('#resTel').value.trim() || null, correo: $('#resCorreo').value.trim().toLowerCase() || null
    }).select().single();
    if (error) throw new Error('No se pudo crear al paciente.');
    pacientes.push(data);
    return data;
  };

  $('#fRes').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#resMsg'); msg.className = 'msg err';
    const prof = $('#resProf').value, f = $('#resFecha').value, h = $('#resHora').value;
    const dur = 60, rep = +$('#resRep').value, boxSel = $('#resBox').value;
    if (!prof) return void (msg.textContent = 'Elige un profesional.');
    if ($('#resPac').value.trim().length < 2) return void (msg.textContent = 'Escribe el nombre del paciente.');
    if (!f || !h) return void (msg.textContent = 'Indica fecha y hora.');
    if (!boxSel) return void (msg.textContent = 'No hay boxes activos.');
    const ch = cierre(f), hi = +h.slice(0, 2) + +h.slice(3, 5) / 60;
    if (!ch) return void (msg.textContent = 'El centro no atiende los domingos.');
    if (hi < DESDE || hi + 1 > ch) return void (msg.textContent = ch === 15 ? 'Los sábados la última sesión parte a las 14:00.' : 'De lunes a viernes la última sesión parte a las 20:00.');

    $('#resSave').disabled = true; msg.className = 'msg'; msg.textContent = 'Reservando…';
    try {
      const pac = await obtenerPaciente();
      const candidatos = boxSel === 'auto' ? boxes.map(b => b.id) : [+boxSel];
      const serie = rep > 1 ? crypto.randomUUID() : null;
      const ok = [], fallas = [];
      for (let k = 0; k < rep; k++) {
        const ini = new Date(`${f}T${h}`); ini.setDate(ini.getDate() + 7 * k);
        const fin = new Date(ini.getTime() + dur * 60000);
        let guardada = null, motivo = '';
        for (const boxId of candidatos) {
          const { error } = await sb().from('reservas_box').insert({
            box_id: boxId, profesional_id: prof, paciente_id: pac.id, horario: rango(ini, fin),
            serie_id: serie, cita_id: ctx?.cita?.id || null
          });
          if (!error) { guardada = boxes.find(b => b.id === boxId)?.nombre; break; }
          motivo = explicar(error);
          if (!(error.message || '').includes('box_sin_choque')) break;    // otro problema: no sirve probar otro box
        }
        if (guardada) ok.push(`${fechaLarga(ini)}, ${guardada}`);
        else fallas.push(`${fechaLarga(ini)} a las ${hhmm(ini)}: ${candidatos.length > 1 && motivo.startsWith('Ese box') ? 'no queda ningún box libre.' : motivo}`);
      }
      if (!fallas.length) {
        $('#dlgBox').close();
        fecha = f;
        await refrescar();
        window.PSadmin.recargar();
        return;
      }
      msg.className = ok.length ? 'msg' : 'msg err';
      msg.innerHTML = (ok.length ? `Reservadas: ${ok.length}.<br>` : '') + 'No se pudo reservar:<br>' + fallas.map(esc).join('<br>');
      if (ok.length) { await refrescar(); window.PSadmin.recargar(); }
    } catch (err) {
      msg.className = 'msg err'; msg.textContent = err.message;
    } finally {
      $('#resSave').disabled = false;
    }
  });

  $('#resPac').addEventListener('input', sincronizarPaciente);
  $('#resClose').addEventListener('click', () => $('#dlgBox').close());

  /* ── Ver y cancelar ── */
  const ver = r => {
    $('#verB').innerHTML = `
      <p><b>${esc(r.pacientes?.nombre)}</b><br>
      <span class="note">${esc(r.pacientes?.telefono || '')}</span></p>
      <p>${esc(r.profesionales?.nombre)}<br>${esc(r.boxes?.nombre)}, ${fechaLarga(r.ini)} de ${hhmm(r.ini)} a ${hhmm(r.fin)}</p>
      ${r.cita_id ? '<p class="note">Reservada desde la agenda web.</p>' : ''}
      ${r.serie_id ? '<p class="note">Es parte de una serie semanal.</p>' : ''}
      <p class="msg err" id="verMsg"></p>
      <div class="stack">
        <button class="btn btn-ghost" type="button" data-cancel="uno">Cancelar esta reserva</button>
        ${r.serie_id ? '<button class="btn btn-ghost" type="button" data-cancel="serie">Cancelar esta y las siguientes de la serie</button>' : ''}
      </div>`;
    $('#verB').dataset.id = r.id;
    $('#dlgVer').showModal();
  };

  $('#verB').addEventListener('click', async e => {
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    const r = reservas.find(x => x.id === $('#verB').dataset.id); if (!r) return;
    b.disabled = true;
    let ids = [r.id];
    if (b.dataset.cancel === 'serie') {
      const { data } = await sb().from('reservas_box').select('id, horario').eq('serie_id', r.serie_id).eq('estado', 'activa');
      ids = (data || []).filter(x => parseRango(x.horario)[0] >= r.ini).map(x => x.id);
    }
    const { error } = await sb().from('reservas_box').update({ estado: 'cancelada' }).in('id', ids);
    if (error) { $('#verMsg').textContent = 'No se pudo cancelar.'; b.disabled = false; return; }
    $('#dlgVer').close();
    await refrescar();
    window.PSadmin.recargar();
  });
  $('#verClose').addEventListener('click', () => $('#dlgVer').close());

  /* ── Grilla: clics y navegación ── */
  $('#bxGrid').addEventListener('click', e => {
    const r = e.target.closest('[data-res]');
    if (r) return ver(reservas.find(x => x.id === r.dataset.res));
    const c = e.target.closest('[data-box]');
    if (c) abrir({ fecha, hora: c.dataset.h, boxId: +c.dataset.box });
  });
  const mover = async n => { const d = new Date(`${fecha}T12:00`); d.setDate(d.getDate() + n); fecha = iso(d); await refrescar(); };
  $('#bxPrev').addEventListener('click', () => mover(-1));
  $('#bxNext').addEventListener('click', () => mover(1));
  $('#bxFecha').addEventListener('change', async e => { if (e.target.value) { fecha = e.target.value; await refrescar(); } });
  $('#bxNueva').addEventListener('click', () => abrir({ fecha }));

  /* ── Configuración ── */
  $('#cfgBoxes').addEventListener('click', async e => {
    const a = e.target.closest('[data-bact]');
    const id = +a?.dataset.bact; if (!id) return;
    const b = todosBoxes.find(x => x.id === id);
    const { error } = await sb().from('boxes').update({ activo: !b.activo }).eq('id', id);
    $('#cfgBoxMsg').textContent = error ? 'No se pudo cambiar el box.' : '';
    refrescar();
  });
  $('#fBox').addEventListener('submit', async e => {
    e.preventDefault();
    const nombre = $('#cfgBoxNombre').value.trim();
    if (!nombre) return void ($('#cfgBoxMsg').textContent = 'Escribe el nombre del box.');
    const { error } = await sb().from('boxes').insert({ nombre, orden: todosBoxes.length + 1 });
    $('#cfgBoxMsg').textContent = error ? (error.code === '23505' ? 'Ya existe un box con ese nombre.' : 'No se pudo agregar el box.') : '';
    if (!error) { $('#cfgBoxNombre').value = ''; refrescar(); }
  });
  $('#cfgProfs').addEventListener('click', async e => {
    const a = e.target.closest('[data-pact]'); if (!a) return;
    const p = profs.find(x => x.id === a.dataset.pact);
    const { error } = await sb().from('profesionales').update({ activo: !p.activo }).eq('id', p.id);
    $('#cfgProfMsg').textContent = error ? 'No se pudo cambiar al profesional.' : '';
    refrescar();
  });
  $('#fProf').addEventListener('submit', async e => {
    e.preventDefault();
    const nombre = $('#cfgProfNombre').value.trim();
    if (nombre.length < 2) return void ($('#cfgProfMsg').textContent = 'Escribe el nombre.');
    const { error } = await sb().from('profesionales').insert({ nombre });
    $('#cfgProfMsg').textContent = error ? 'No se pudo agregar.' : '';
    if (!error) { $('#cfgProfNombre').value = ''; refrescar(); }
  });

  window.PSBoxes = {
    mostrar: refrescar,
    asignar: async cita => { await cargarBase(); abrir({ cita }); }
  };
}
