{
  const CFG = window.PS_CONFIG || {};
  // Horas de inicio posibles (la base de datos aplica las mismas reglas)
  //   Presencial (horario del centro): lunes a viernes 09:00-20:00, sábado 09:00-14:00
  //   Online: lunes a viernes 09:00-20:00, sin sábados
  const rangoDe = (modo, dia) => {
    const d = dia.getDay();
    if (d === 0) return null;
    if (d === 6) return modo === 'Presencial' ? { desde: 9, ultima: 14 } : null;
    return { desde: 9, ultima: 20 };
  };
  const DIAS_ATENCION = [1, 2, 3, 4, 5, 6];   // lunes a sábado (sábado solo presencial)
  const DIAS_VISIBLES = 15;

  const $ = s => document.querySelector(s);
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const waLink = txt => `https://wa.me/${CFG.whatsapp || '56965328717'}?text=${encodeURIComponent(txt)}`;
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fechaLarga = d => `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;

  const sb = window.supabase && CFG.supabaseUrl
    ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey)
    : null;

  /* Tema claro / oscuro */
  const root = document.documentElement;
  $('#theme').addEventListener('click', () => {
    const dark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('ps-theme', root.dataset.theme); } catch (e) {}
  });

  document.querySelectorAll('[data-wa]').forEach(a => { a.href = waLink(a.dataset.wa); });
  $('#year').textContent = new Date().getFullYear();

  /* Agenda */
  const state = { modo: 'Presencial', dia: null, hora: null, ocupadas: new Set() };

  const proximosDias = () => {
    const out = [];
    const d = new Date(); d.setHours(0, 0, 0, 0);
    while (out.length < DIAS_VISIBLES) {
      if (DIAS_ATENCION.includes(d.getDay())) out.push(new Date(d));
      d.setDate(d.getDate() + 1);
    }
    return out;
  };

  const horasDe = (modo, dia) => {
    const r = rangoDe(modo, dia);
    if (!r) return [];
    const limite = Date.now() + 2 * 3600e3;
    const out = [];
    for (let h = r.desde; h <= r.ultima; h++) {
      const t = new Date(dia); t.setHours(h);
      const hh = `${String(h).padStart(2, '0')}:00`;
      if (+t > limite && !state.ocupadas.has(`${iso(dia)} ${hh}`)) out.push(hh);
    }
    return out;
  };

  const cargarOcupadas = async () => {
    if (!sb) return;
    const dias = proximosDias();
    const { data, error } = await sb.rpc('horas_ocupadas', { p_desde: iso(dias[0]), p_hasta: iso(dias[dias.length - 1]) });
    if (error) { $('#err').textContent = 'No pudimos cargar la disponibilidad. Recarga la página o escríbenos por WhatsApp.'; return; }
    state.ocupadas = new Set((data || []).map(r => `${r.fecha} ${r.hora}`));
  };

  const renderDias = () => {
    const dias = proximosDias().filter(d => horasDe(state.modo, d).length);
    if (!state.dia || !dias.some(d => +d === +state.dia)) state.dia = dias[0] || null;
    $('#days').innerHTML = dias.length ? dias.map(d => `
      <button type="button" class="day" data-d="${+d}" aria-pressed="${+d === +state.dia}">
        <small>${DIAS[d.getDay()]}</small><b>${d.getDate()}</b><small>${MESES[d.getMonth()]}</small>
      </button>`).join('') : '<p class="note">No hay horas disponibles en las próximas semanas. Escríbenos por WhatsApp.</p>';
    renderHoras();
  };

  const renderHoras = () => {
    const horas = state.dia ? horasDe(state.modo, state.dia) : [];
    if (!horas.includes(state.hora)) state.hora = null;
    $('#slots').innerHTML = horas.length
      ? horas.map(h => `<button type="button" class="slot" data-h="${h}" aria-pressed="${h === state.hora}">${h}</button>`).join('')
      : '<p class="note">No hay horas para este día. Elige otro.</p>';
    renderResumen();
  };

  const renderResumen = () => {
    $('#sum').textContent = state.dia && state.hora
      ? `${state.modo}, ${fechaLarga(state.dia)} a las ${state.hora}.`
      : 'Elige un día y una hora.';
  };

  document.querySelectorAll('input[name=modo]').forEach(r =>
    r.addEventListener('change', () => { state.modo = r.value; renderDias(); }));

  $('#days').addEventListener('click', e => {
    const b = e.target.closest('.day'); if (!b) return;
    state.dia = new Date(+b.dataset.d);
    $('#days').querySelectorAll('.day').forEach(x => x.setAttribute('aria-pressed', x === b));
    renderHoras();
  });

  $('#slots').addEventListener('click', e => {
    const b = e.target.closest('.slot'); if (!b) return;
    state.hora = b.dataset.h;
    $('#slots').querySelectorAll('.slot').forEach(x => x.setAttribute('aria-pressed', x === b));
    renderResumen();
  });

  const ERRORES = {
    HORA_OCUPADA: 'Alguien acaba de tomar esa hora. Elige otra, por favor.',
    HORA_BLOQUEADA: 'Esa hora ya no está disponible. Elige otra, por favor.',
    MUY_PRONTO: 'Las horas se reservan con al menos 2 horas de anticipación.',
    FUERA_DE_HORARIO: 'Esa hora está fuera del horario de atención.',
    DIA_SIN_ATENCION: 'Ese día no hay atención.'
  };

  $('#form').addEventListener('submit', async e => {
    e.preventDefault();
    const nombre = $('#nombre').value.trim();
    const tel = $('#tel').value.trim();
    const correo = $('#correo').value.trim();
    const para = document.querySelector('input[name=para]:checked').value;
    const msg = $('#msg').value.trim();
    const err = $('#err');

    let problema = '';
    if (!state.dia || !state.hora) problema = 'Elige un día y una hora.';
    else if (nombre.length < 2) problema = 'Escribe tu nombre.';
    else if (tel.replace(/\D/g, '').length < 8) problema = 'Escribe un teléfono válido.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) problema = 'Escribe un correo válido. Ahí te llegará el recordatorio.';
    else if (!$('#ok').checked) problema = 'Acepta el uso de tus datos para coordinar la atención.';
    err.textContent = problema;
    if (problema) return;

    if (!sb) { err.textContent = 'La agenda no está conectada. Escríbenos por WhatsApp.'; return; }

    const btn = $('#send');
    btn.disabled = true; btn.textContent = 'Reservando…';
    const { error } = await sb.rpc('reservar_cita', {
      p_fecha: iso(state.dia), p_hora: state.hora, p_modo: state.modo, p_para: para,
      p_nombre: nombre, p_telefono: tel, p_correo: correo, p_comentario: msg || null
    });
    btn.disabled = false; btn.textContent = 'Reservar hora';

    if (error) {
      const code = Object.keys(ERRORES).find(k => (error.message || '').includes(k));
      err.textContent = code ? ERRORES[code] : 'No pudimos reservar la hora. Inténtalo de nuevo o escríbenos por WhatsApp.';
      if (code === 'HORA_OCUPADA' || code === 'HORA_BLOQUEADA') { await cargarOcupadas(); renderDias(); }
      return;
    }

    $('#doneTxt').textContent = `${state.modo}, ${fechaLarga(state.dia)} a las ${state.hora}. El día anterior te llegará un correo a ${correo} para confirmar tu asistencia.`;
    $('#form').classList.add('is-done');
    $('#done').classList.add('on');
    $('#form').scrollIntoView({ block: 'start' });
  });

  $('#again').addEventListener('click', async () => {
    $('#form').reset();
    $('#form').classList.remove('is-done');
    $('#done').classList.remove('on');
    state.modo = 'Presencial'; state.hora = null;
    await cargarOcupadas(); renderDias();
  });

  renderDias();
  cargarOcupadas().then(renderDias);
}
