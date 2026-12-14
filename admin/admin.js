{
  const CFG = window.PS_CONFIG;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const ESTADOS = {
    pendiente: 'Sin confirmar', confirmada: 'Confirmada', cambio_solicitado: 'Pidió cambiar',
    cancelada: 'Cancelada', asistio: 'Asistió', no_asistio: 'No asistió'
  };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hora = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const fechaLarga = d => `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
  const inicioDia = (off = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + off); return d; };
  const telWa = t => { let n = String(t).replace(/\D/g, ''); if (n.length === 9 && n[0] === '9') n = '56' + n; return n; };

  let citas = [];
  let boxPorCita = {};
  window.PSsb = sb;
  window.PSadmin = { recargar: () => cargar(), citas: () => citas };

  /* ── Tema ── */
  const root = document.documentElement;
  $('#theme').addEventListener('click', () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('ps-theme', root.dataset.theme); } catch (e) {}
  });

  /* ── Sesión ── */
  const mostrarLogin = () => { $('#vApp').hidden = true; $('#vLogin').hidden = false; };

  const entrar = async () => {
    const { data: pf } = await sb.rpc('mi_perfil');
    const perfil = pf && pf[0];
    if (!perfil) {
      await sb.auth.signOut();
      mostrarLogin();
      $('#lErr').textContent = 'Esta cuenta no tiene acceso al panel.';
      return;
    }
    window.PSperfil = perfil;
    const web = perfil.gestiona_web;          // directores y dueña de la agenda web
    $$('[data-web]').forEach(el => { el.hidden = !web; });
    $('#vLogin').hidden = true; $('#vApp').hidden = false;
    $('#hello').textContent = web ? `Agenda de ${fechaLarga(new Date())}` : `Hola, ${perfil.nombre.split(' ')[0]}`;
    $('#nFecha').value = iso(inicioDia(1));
    $('#bFecha').value = iso(inicioDia(1));
    if (web) await cargar();
    else $('[data-tab=boxes]').click();
  };

  $('#fLogin').addEventListener('submit', async e => {
    e.preventDefault();
    $('#lErr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: $('#lEmail').value.trim(), password: $('#lPass').value });
    if (error) { $('#lErr').textContent = 'Correo o contraseña incorrectos.'; return; }
    entrar();
  });

  $('#lForgot').addEventListener('click', async () => {
    const email = $('#lEmail').value.trim();
    if (!email) { $('#lErr').textContent = 'Escribe tu correo y vuelve a apretar "Olvidé mi contraseña".'; return; }
    await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    $('#lErr').textContent = 'Si el correo está registrado, te llegará un enlace para crear una contraseña nueva.';
  });

  $('#fNewPass').addEventListener('submit', async e => {
    e.preventDefault();
    const p = $('#nPass').value;
    if (p.length < 8) { $('#nErr').textContent = 'Usa al menos 8 caracteres.'; return; }
    const { error } = await sb.auth.updateUser({ password: p });
    if (error) { $('#nErr').textContent = 'No se pudo guardar. Pide un enlace nuevo.'; return; }
    $('#fNewPass').hidden = true; $('#fLogin').hidden = false;
    entrar();
  });

  sb.auth.onAuthStateChange(ev => {
    if (ev === 'PASSWORD_RECOVERY') {
      $('#vApp').hidden = true; $('#vLogin').hidden = false;
      $('#fLogin').hidden = true; $('#fNewPass').hidden = false;
    }
  });

  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); mostrarLogin(); });

  /* ── Pestañas ── */
  $$('.tab').forEach(t => t.addEventListener('click', () => {
    $$('.tab').forEach(x => x.setAttribute('aria-selected', x === t));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== t.dataset.tab; });
    if (t.dataset.tab === 'bloqueos') cargarBloqueos();
    if (t.dataset.tab === 'boxes') window.PSBoxes.mostrar();
  }));

  /* ── Citas ── */
  const cargar = async () => {
    if (!window.PSperfil?.gestiona_web) return;
    const { data, error } = await sb.from('citas').select('*')
      .gte('inicio', inicioDia(0).toISOString()).lt('inicio', inicioDia(7).toISOString())
      .order('inicio');
    if (error) { $('#listHoy').innerHTML = '<p class="err">No se pudieron cargar las citas. Revisa tu conexión y aprieta Actualizar.</p>'; return; }
    citas = data;
    boxPorCita = {};
    const ids = citas.filter(c => c.modo === 'Presencial').map(c => c.id);
    if (ids.length) {
      const { data: rb } = await sb.from('reservas_box').select('cita_id, boxes(nombre)').eq('estado', 'activa').in('cita_id', ids);
      (rb || []).forEach(r => { boxPorCita[r.cita_id] = r.boxes?.nombre; });
    }
    render();
  };

  const filaCita = c => {
    const d = new Date(c.inicio);
    const recordatorio = `Hola ${c.nombre.split(' ')[0]}, te escribe Pía Santana. Te recuerdo tu sesión ${c.modo.toLowerCase()} del ${fechaLarga(d)} a las ${hora(d)}. ¿Me confirmas tu asistencia?`;
    return `<div class="cita">
      <div class="h">${hora(d)}</div>
      <div>
        <div class="n">${esc(c.nombre)}<span class="chip e-${c.estado}">${ESTADOS[c.estado]}</span></div>
        <div class="m">${esc(c.modo)}, ${esc(c.para)}${c.origen === 'manual' ? ', agendada por ti' : ''}</div>
        <div class="m"><a href="tel:${esc(c.telefono)}">${esc(c.telefono)}</a> &nbsp; <a href="mailto:${esc(c.correo)}">${esc(c.correo)}</a></div>
        ${c.recordatorio_enviado_at ? '<div class="m">Recordatorio enviado</div>' : ''}
        ${c.comentario ? `<div class="c">${esc(c.comentario)}</div>` : ''}
        ${c.modo === 'Presencial' && c.estado !== 'cancelada'
          ? (boxPorCita[c.id] ? `<span class="boxchip">${esc(boxPorCita[c.id])}</span>` : `<button class="btn btn-ghost sm" type="button" data-asignar="${c.id}" style="margin-top:8px">Asignar box</button>`)
          : ''}
      </div>
      <div class="acts">
        <a class="btn btn-ghost sm" target="_blank" rel="noopener" href="https://wa.me/${telWa(c.telefono)}?text=${encodeURIComponent(recordatorio)}">WhatsApp</a>
        <label><span class="note" hidden>Estado</span>
          <select data-id="${c.id}" aria-label="Estado de la cita de ${esc(c.nombre)}">
            ${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${k === c.estado ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </label>
      </div>
    </div>`;
  };

  const render = () => {
    const hoyIso = iso(new Date());
    const deHoy = citas.filter(c => iso(new Date(c.inicio)) === hoyIso);
    const activasHoy = deHoy.filter(c => c.estado !== 'cancelada');
    const cuenta = e => activasHoy.filter(c => c.estado === e).length;
    $('#stats').innerHTML = [
      [activasHoy.length, 'sesiones hoy'],
      [cuenta('confirmada'), 'confirmadas'],
      [cuenta('pendiente'), 'sin confirmar'],
      [citas.filter(c => c.estado === 'cambio_solicitado').length, 'piden cambio esta semana']
    ].map(([n, t]) => `<div class="stat"><b>${n}</b><span>${t}</span></div>`).join('');

    $('#listHoy').innerHTML = deHoy.length
      ? deHoy.map(filaCita).join('')
      : '<p class="empty">Hoy no tienes sesiones agendadas.</p>';

    const porDia = {};
    citas.forEach(c => { const k = iso(new Date(c.inicio)); (porDia[k] ||= []).push(c); });
    const dias = Object.keys(porDia).sort();
    $('#listSemana').innerHTML = dias.length
      ? dias.map(k => `<h3 class="day-h">${fechaLarga(new Date(porDia[k][0].inicio))}</h3>${porDia[k].map(filaCita).join('')}`).join('')
      : '<p class="empty">No hay sesiones en los próximos 7 días.</p>';
  };

  document.addEventListener('change', async e => {
    const s = e.target.closest('select[data-id]'); if (!s) return;
    s.disabled = true;
    const { error } = await sb.from('citas').update({ estado: s.value }).eq('id', s.dataset.id);
    s.disabled = false;
    if (error) { alertar(error.message.includes('citas_inicio_activa') ? 'Esa hora ya tiene otra cita activa.' : 'No se pudo cambiar el estado.'); }
    await cargar();
  });

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-asignar]'); if (!b) return;
    const c = citas.find(x => x.id === b.dataset.asignar);
    if (c) window.PSBoxes.asignar(c);
  });

  const alertar = t => { $('#dlgT').textContent = 'Aviso'; $('#dlgB').innerHTML = `<p>${esc(t)}</p>`; $('#dlg').showModal(); };
  $('#dlgClose').addEventListener('click', () => $('#dlg').close());
  $('#refresh').addEventListener('click', () => { cargar(); if (!$('[data-panel=bloqueos]').hidden) cargarBloqueos(); if (!$('[data-panel=boxes]').hidden) window.PSBoxes.mostrar(); });
  setInterval(() => { if (!document.hidden && !$('#vApp').hidden) cargar(); }, 60000);

  /* ── Nueva cita manual ── */
  $('#fNueva').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#nMsg'); msg.className = 'msg err';
    const f = $('#nFecha').value, h = $('#nHora').value;
    const nombre = $('#nNombre').value.trim(), tel = $('#nTel').value.trim(), correo = $('#nCorreo').value.trim().toLowerCase();
    if (!f || !h) return void (msg.textContent = 'Indica fecha y hora.');
    if (nombre.length < 2) return void (msg.textContent = 'Escribe el nombre.');
    if (tel.replace(/\D/g, '').length < 8) return void (msg.textContent = 'Escribe un teléfono válido.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return void (msg.textContent = 'Escribe un correo válido.');
    const inicio = new Date(`${f}T${h.slice(0, 2)}:00`);
    const { error } = await sb.from('citas').insert({
      inicio: inicio.toISOString(), modo: $('#nModo').value, para: $('#nPara').value,
      nombre, telefono: tel, correo, comentario: $('#nNota').value.trim() || null, origen: 'manual', estado: 'pendiente'
    });
    if (error) { msg.textContent = error.message.includes('citas_inicio_activa') ? 'Ya hay una cita activa a esa hora.' : 'No se pudo guardar la cita.'; return; }
    msg.className = 'msg ok';
    msg.textContent = `Cita guardada: ${nombre}, ${fechaLarga(inicio)} a las ${hora(inicio)}.`;
    $('#fNueva').reset(); $('#nFecha').value = f; $('#nHora').value = '10:00';
    cargar();
  });

  /* ── Bloqueos ── */
  $('#bTodo').addEventListener('change', e => { $('#bHoras').hidden = e.target.checked; });

  const cargarBloqueos = async () => {
    const { data, error } = await sb.from('bloqueos').select('*').gte('fin', new Date().toISOString()).order('inicio');
    if (error) { $('#listBloq').innerHTML = '<p class="err">No se pudieron cargar los bloqueos.</p>'; return; }
    $('#listBloq').innerHTML = data.length ? data.map(b => {
      const a = new Date(b.inicio), z = new Date(b.fin);
      const todo = hora(a) === '00:00' && hora(z) === '00:00';
      return `<div class="row"><div><b>${fechaLarga(a)}</b><div class="m note">${todo ? 'Todo el día' : `${hora(a)} a ${hora(z)}`}${b.motivo ? `, ${esc(b.motivo)}` : ''}</div></div>
        <button class="btn btn-ghost sm" type="button" data-del="${b.id}">Quitar</button></div>`;
    }).join('') : '<p class="empty">No tienes horarios bloqueados.</p>';
  };

  $('#listBloq').addEventListener('click', async e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    b.disabled = true;
    await sb.from('bloqueos').delete().eq('id', b.dataset.del);
    cargarBloqueos();
  });

  $('#fBloq').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#bMsg'); msg.className = 'msg err';
    const f = $('#bFecha').value;
    if (!f) return void (msg.textContent = 'Elige una fecha.');
    let a, z;
    if ($('#bTodo').checked) { a = new Date(`${f}T00:00`); z = new Date(a); z.setDate(z.getDate() + 1); }
    else {
      a = new Date(`${f}T${$('#bDesde').value.slice(0, 2)}:00`);
      z = new Date(`${f}T${$('#bHasta').value.slice(0, 2)}:00`);
      if (!(z > a)) return void (msg.textContent = 'La hora de término debe ser después de la de inicio.');
    }
    const choque = citas.filter(c => c.estado !== 'cancelada' && new Date(c.inicio) >= a && new Date(c.inicio) < z);
    const { error } = await sb.from('bloqueos').insert({ inicio: a.toISOString(), fin: z.toISOString(), motivo: $('#bMotivo').value.trim() || null });
    if (error) { msg.textContent = 'No se pudo bloquear el horario.'; return; }
    msg.className = 'msg ok';
    msg.textContent = choque.length
      ? `Horario bloqueado. Ojo: ya tienes ${choque.length} ${choque.length === 1 ? 'cita' : 'citas'} en ese rango; avísales o cámbialas.`
      : 'Horario bloqueado.';
    $('#bMotivo').value = '';
    cargarBloqueos();
  });

  /* ── Envío manual de correos ── */
  $$('[data-send]').forEach(b => b.addEventListener('click', async () => {
    const tipo = b.dataset.send;
    const msg = $('#sMsg'); msg.className = 'msg'; msg.textContent = 'Enviando…';
    $$('[data-send]').forEach(x => { x.disabled = true; });
    const { data, error } = await sb.functions.invoke('correos', { body: { tipo, forzar: true } });
    $$('[data-send]').forEach(x => { x.disabled = false; });
    if (error || data?.error) { msg.className = 'msg err'; msg.textContent = 'No se pudo enviar. Revisa la configuración de correo.'; return; }

    const previas = tipo === 'resumen' ? (data.preview ? [data] : []) : (data.detalle || []).filter(x => x.preview);
    if (previas.length) {
      msg.textContent = 'El envío de correos aún no está activado. Te muestro cómo se verían.';
      $('#dlgT').textContent = 'Vista previa del correo';
      $('#dlgB').innerHTML = previas.map((p, i) => `<p><b>${esc(p.subject)}</b>${p.correo ? `<br><span class="note">Para ${esc(p.correo)}</span>` : ''}</p><iframe sandbox title="Correo ${i + 1}"></iframe>`).join('');
      $$('#dlgB iframe').forEach((f, i) => { f.srcdoc = previas[i].html; });
      $('#dlg').showModal();
      return;
    }
    msg.className = 'msg ok';
    if (tipo === 'resumen') msg.textContent = data.omitido ? `No se envió: ${data.omitido}.` : `Resumen enviado a ${data.para.join(', ')} (${data.sesiones} sesiones).`;
    else {
      const env = (data.detalle || []).filter(x => !x.error).length;
      const fall = (data.detalle || []).filter(x => x.error).length;
      msg.textContent = data.total ? `Recordatorios enviados: ${env}${fall ? `. Fallaron: ${fall}` : ''}.` : 'Mañana no hay citas sin confirmar.';
      cargar();
    }
  }));

  /* ── Inicio ── */
  (async () => {
    const { data: { session } } = await sb.auth.getSession();
    if (location.hash.includes('type=recovery')) return;
    if (session) entrar(); else mostrarLogin();
  })();
}
