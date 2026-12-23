// Vista rápida de una barra. La ficha de Haku conserva las validaciones y todas las escrituras.
(() => {
    'use strict';
    let abierta = null;
    const permiso = nombre => window.haikuTienePermiso?.(nombre) === true;
    const dinero = valor => '$' + valor.toLocaleString('es-CL');
    const fecha = valor => String(valor || '').slice(0, 10);
    const fechaVisible = valor => fecha(valor).split('-').reverse().join('/');
    const selectores = { editar: '[data-reserva-editar]', historial: '[data-reserva-historial]',
        estado: '[data-reserva-estado-operativo]' };

    function elemento(tipo, clase, texto) {
        const nodo = document.createElement(tipo);
        nodo.className = clase;
        if (texto != null) nodo.textContent = texto;
        return nodo;
    }

    function boton(accion, texto) {
        const nodo = elemento('button', 'hcf-boton', texto);
        nodo.type = 'button';
        nodo.dataset.hcf = accion;
        return nodo;
    }

    function cerrar(devolverFoco = false) {
        if (!abierta) return;
        const { ancla, raiz, eventos, observador } = abierta;
        abierta = null;
        eventos.abort();
        observador.disconnect();
        raiz.remove();
        ancla.removeAttribute('aria-expanded');
        if (devolverFoco && ancla.isConnected) ancla.focus({ preventScroll: true });
    }

    function ubicar() {
        if (!abierta) return;
        const { raiz, ancla } = abierta;
        const caja = ancla.getBoundingClientRect();
        if (!ancla.isConnected || !caja.width) return cerrar();
        const ancho = raiz.offsetWidth, alto = raiz.offsetHeight;
        const borde = 8;
        const tope = valor => Math.max(borde, valor);
        let x = caja.left + (caja.width - ancho) / 2;
        let y = caja.bottom + borde;
        if (innerWidth < 560) {
            x = (innerWidth - ancho) / 2;
            y = innerHeight - alto - borde;
        } else if (caja.right + ancho + 2 * borde <= innerWidth || caja.left >= ancho + 2 * borde) {
            x = caja.right + ancho + 2 * borde <= innerWidth ? caja.right + borde : caja.left - ancho - borde;
            y = caja.top + (caja.height - alto) / 2;
        } else if (y + alto > innerHeight - borde && caja.top >= alto + 2 * borde) {
            y = caja.top - alto - borde;
        }
        raiz.style.left = tope(Math.min(x, innerWidth - ancho - borde)) + 'px';
        raiz.style.top = tope(Math.min(y, innerHeight - alto - borde)) + 'px';
    }

    function verificar(ficha, barra) {
        const lista = ficha?.estadias;
        if (String(ficha?.reserva?.id) !== String(barra.reservaId) || !Array.isArray(lista) ||
            lista.some(e => !e?.id || (e.reserva_id && String(e.reserva_id) !== String(barra.reservaId)))) return null;
        const tramos = lista.filter(e => (!barra.estadiaId || String(e.id) === String(barra.estadiaId))
            && Number(e.cabana_numero) === Number(barra.numeroCabana)
            && fecha(e.fecha_ingreso) === barra.fechaIngreso);
        if (tramos.length !== 1) return null;
        const tramo = tramos[0];
        const duracion = (Date.parse(fecha(tramo.fecha_salida)) - Date.parse(fecha(tramo.fecha_ingreso))) / 86400000;
        const visita = tramo.tipo_estadia === 'fullday';
        if (visita !== Boolean(barra.esFullDay) || duracion !== (visita ? 0 : Number(barra.noches))) return null;
        return tramo;
    }

    // La barra ya identifica el tramo y su duración. Importes, estado y acciones
    // esperan la respuesta actual del servidor y la comprobación de la estadía.
    function vistaInicial(barra) {
        const inicio = Date.parse(barra.fechaIngreso);
        const noches = Number(barra.noches);
        if (!Number.isFinite(inicio) || (!barra.esFullDay && (!Number.isInteger(noches) || noches < 1))) return null;
        return resumen(null, {
            tipo_estadia: barra.esFullDay ? 'fullday' : 'alojamiento',
            fecha_ingreso: barra.fechaIngreso,
            fecha_salida: barra.esFullDay ? barra.fechaIngreso : new Date(inicio + noches * 86400000).toISOString()
        });
    }

    function resumen(ficha, e) {
        const panel = elemento('dl', 'hcf-resumen');
        const dato = (label, valor) => {
            const par = elemento('div', 'hcf-dato');
            par.append(elemento('dt', '', label), elemento('dd', '', valor));
            panel.append(par);
            return par;
        };
        if (e.tipo_estadia === 'fullday') dato('Full Day', fechaVisible(e.fecha_ingreso));
        else {
            dato('Ingreso', fechaVisible(e.fecha_ingreso));
            dato('Salida', fechaVisible(e.fecha_salida));
        }
        if (!ficha) return panel;
        const personas = Number(e.huespedes_total) || Number(e.adultos) + Number(e.ninos ?? 0);
        dato('Huéspedes', personas > 0 ? (e.huespedes_total && !e.adultos ? personas+' · Sin desglose' : personas) : 'Sin registro');
        dato('Llegada prevista', String(e.hora_ingreso_prevista || '').slice(0, 5) || 'Sin definir');

        // Importes de toda la reserva, nunca prorrateados por cabaña ni tomados del calendario.
        const activos = ficha.cargos?.filter(c => c.estado === 'activo');
        const completos = activos?.length && activos.every(c => c.saldo_cargo != null &&
            (c.monto_ajustado ?? c.monto) != null);
        const totales = completos && window.HAIKU_FINANZAS_RESUMEN_V1?.calcular(ficha.cargos, ficha.pagos);
        if (Number.isFinite(totales?.total) && Number.isFinite(totales?.saldo)) {
            dato('Total reserva', dinero(totales.total));
            const saldo = dato('Saldo pendiente', dinero(totales.saldo));
            saldo.classList.toggle('hcf-pendiente', totales.saldo > 0);
            if (ficha.estadias.length > 1) dato('Importes para', ficha.estadias.length + ' estadías');
        } else dato('Importes', 'Sin verificar');
        return panel;
    }

    function pintar(s, ficha, e) {
        s.registro = { ...s.barra, estadiaId: String(e.id) };
        const { cabecera, cuerpo, titulo } = s;
        const reserva = ficha.reserva;
        const estados = window.HAIKU_RESERVA_ESTADO_MANUAL_V1;
        const estado = estados?.actual(ficha, e) || e.estado_estadia;
        const etiqueta = estados?.etiqueta(estado) || estado;
        titulo.textContent = reserva.titular_nombre || s.barra.titular;
        const origen = [String(reserva.codigo_haiku ?? '').trim(), reserva.cloudbeds_id && 'Cloudbeds ' + reserva.cloudbeds_id]
            .filter(Boolean).join(' · ');
        if (origen) cabecera.querySelector('.hcf-identidad').append(elemento('small', '', origen));
        if (etiqueta) {
            const chip = elemento('span', 'hcf-estado', etiqueta);
            chip.dataset.estado = estado;
            cabecera.insertBefore(chip, cabecera.lastChild);
        }

        const opciones = elemento('div', 'hcf-opciones');
        const tabs = elemento('div', 'hcf-tabs');
        const acciones = elemento('div', 'hcf-acciones');
        const notas = elemento('div', 'hcf-notas');
        const registros = ficha.notas || [];
        const verReserva = boton('reserva', 'Reserva');
        const verNotas = boton('notas', 'Notas (' + registros.length + ')');
        tabs.append(verReserva, verNotas);
        for (const nota of registros) {
            const fechaNota = nota.fecha_operacion || nota.creado_en;
            if (fechaNota) notas.append(elemento('small', '', fechaVisible(fechaNota)));
            notas.append(elemento('p', '', nota.texto));
        }
        if (reserva.observaciones) {
            notas.append(elemento('small', '', 'Observaciones'), elemento('p', '', reserva.observaciones));
        }
        if (!notas.children.length) notas.append(elemento('p', '', 'Sin notas registradas.'));
        function cambiarTab(mostrarNotas) {
            notas.hidden = !mostrarNotas;
            acciones.hidden = mostrarNotas;
            verReserva.setAttribute('aria-pressed', String(!mostrarNotas));
            verNotas.setAttribute('aria-pressed', String(mostrarNotas));
            ubicar();
        }
        verReserva.addEventListener('click', () => cambiarTab(false));
        verNotas.addEventListener('click', () => cambiarTab(true));
        cambiarTab(false);
        acciones.append(boton('datos', 'Datos de la reserva'));
        const finalizada = ['cancelada', 'checked_out', 'no_show'].includes(estado);
        if (!finalizada && permiso('reservas.editar') && typeof abrirModalEditarReserva === 'function' &&
            typeof window.haikuPrepararEdicionFichaSupabaseV2 === 'function') {
            acciones.append(boton('editar', 'Editar reserva'));
        }
        if (!finalizada && estados && estados.opciones(ficha, e, permiso).some(o => !o.motivo)) {
            acciones.append(boton('estado', estado === 'pendiente' && permiso('reservas.editar')
                ? 'Confirmar o cambiar estado' : 'Revisar estado'));
        }
        if (typeof window.HistorialSupabase?.abrirReserva === 'function') acciones.append(boton('historial', 'Ver historial'));
        opciones.append(tabs, acciones, notas);
        cuerpo.replaceChildren(resumen(ficha, e), opciones);
        ubicar();
    }

    async function irAFicha(s, accion) {
        if (!s.registro || !permiso('reservas.ver') || window.haikuSesion?.auth?.id !== s.usuario) return cerrar();
        cerrar();
        // Se delega al drawer oficial, que vuelve a leer y verificar el ID antes de editar.
        const ok = await abrirReservaCalendario(s.registro, s.ancla);
        if (!ok || !selectores[accion] || abierta || !permiso('reservas.ver') ||
            !window.haikuSesion || window.haikuSesion.auth?.id !== s.usuario) return;
        const drawer = document.getElementById('sites-resumen-reserva-drawer');
        const contenido = drawer?.querySelector('[data-reserva-contenido]');
        if (!drawer || drawer.hidden || !contenido || contenido.hidden ||
            drawer.dataset.haikuInspectorEntidadId !== String(s.registro.reservaId) ||
            Number(contenido.dataset.numeroCabana) !== Number(s.registro.numeroCabana) ||
            fecha(contenido.dataset.fechaIngreso) !== s.registro.fechaIngreso) return;
        // Estado sólo abre las opciones. Ninguna acción aquí confirma un cambio.
        drawer.querySelector(selectores[accion])?.click();
    }

    async function cargar(s) {
        let ficha;
        try {
            ficha = await (window.haikuLeerResumenCalendarioV2
                ? window.haikuLeerResumenCalendarioV2(s.barra.reservaId, s.eventos.signal)
                : window.haikuLeerFichaSupabaseV2(s.barra.reservaId));
        } catch { /* Se ofrece reintento sin reutilizar datos de otra ficha. */ }
        if (abierta !== s) return;
        if (!window.haikuSesion || window.haikuSesion.auth?.id !== s.usuario || !permiso('reservas.ver')) return cerrar();
        const e = verificar(ficha, s.barra);
        if (e) return pintar(s, ficha, e);
        const aviso = ficha ? 'La estadía cambió. Actualiza el calendario y vuelve a abrirla.'
            : 'No se pudo consultar la reserva.';
        s.cuerpo.replaceChildren(elemento('p', 'hcf-aviso', aviso));
        if (!ficha) s.cuerpo.append(boton('reintentar', 'Reintentar'));
        ubicar();
    }

    function abrir(barra, ancla) {
        if (barra.esBloqueo || !barra.reservaId || !window.haikuSesion?.auth?.id || !permiso('reservas.ver') ||
            typeof (window.haikuLeerResumenCalendarioV2 || window.haikuLeerFichaSupabaseV2) !== 'function') return false;
        if (abierta?.ancla === ancla) { cerrar(true); return true; }
        cerrar();
        // El calendario multitramos añade un sufijo visual temporal al ID de la reserva.
        barra = { ...barra, reservaId: String(barra.reservaId).split('::TRAMO::')[0] };
        const raiz = elemento('section', 'hcf');
        raiz.id = 'hcl-ficha';
        raiz.setAttribute('role', 'dialog');
        raiz.setAttribute('aria-labelledby', 'hcf-titulo');
        const cabecera = elemento('div', 'hcf-cabecera');
        const identidad = elemento('div', 'hcf-identidad');
        const titulo = elemento('h3', '', barra.titular);
        titulo.id = 'hcf-titulo';
        identidad.append(elemento('small', '', 'Cabaña ' + barra.numeroCabana), titulo);
        const salir = boton('cerrar', '×');
        salir.setAttribute('aria-label', 'Cerrar resumen');
        cabecera.append(identidad, salir);
        const cuerpo = elemento('div', 'hcf-cuerpo');
        const inicial = vistaInicial(barra);
        if (inicial) cuerpo.append(inicial);
        const aviso = elemento('p', 'hcf-aviso', 'Verificando estado e importes…');
        aviso.setAttribute('role', 'status');
        cuerpo.append(aviso);
        raiz.append(cabecera, cuerpo);
        document.body.append(raiz);
        const eventos = new AbortController();
        const observador = new ResizeObserver(ubicar);
        const s = abierta = { barra, ancla, raiz, cuerpo, cabecera, titulo, eventos, observador,
            usuario: window.haikuSesion.auth?.id };
        const opciones = { signal: eventos.signal };
        const fuera = e => { if (!raiz.contains(e.target) && !ancla.contains(e.target)) cerrar(); };
        document.addEventListener('pointerdown', fuera, { ...opciones, capture: true });
        document.addEventListener('focusin', fuera, opciones);
        document.addEventListener('scroll', e => { if (!raiz.contains(e.target)) cerrar(); },
            { ...opciones, capture: true });
        window.addEventListener('resize', ubicar, opciones);
        window.addEventListener('haiku:privacidad-cambio', e => { if (e.detail?.bloqueada) cerrar(); }, opciones);
        window.addEventListener('haiku:auth-ready', () => cerrar(), opciones);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cerrar(true);
            }
        }, { ...opciones, capture: true });
        raiz.addEventListener('click', e => {
            e.stopPropagation();
            const accion = e.target.closest('button')?.dataset.hcf;
            if (accion === 'cerrar') cerrar(true);
            else if (accion === 'reintentar') abrirDeNuevo();
            else if (accion === 'datos' || selectores[accion]) irAFicha(s, accion);
        });
        function abrirDeNuevo() {
            cerrar();
            abrir(barra, ancla);
        }
        observador.observe(ancla);
        observador.observe(raiz);
        ancla.setAttribute('aria-expanded', 'true');
        ubicar();
        salir.focus({ preventScroll: true });
        cargar(s);
        return true;
    }

    window.HAIKU_CALENDARIO_FICHA_V1 = Object.freeze({ abrir, cerrar });
})();
