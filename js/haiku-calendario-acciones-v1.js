// Selección de ingresos y salidas. Solo Guardar escribe un bloqueo en Supabase.
(() => {
    'use strict';
    const raiz = document.getElementById('calendario-linea');
    const visor = raiz?.querySelector('.hcl-scroll');
    if (!visor) return;
    const clp = new Intl.NumberFormat('es-CL', {style:'currency', currency:'CLP', maximumFractionDigits:0});
    const corta = f => f.split('-').reverse().slice(0,2).join('/');
    const fecha = f => f.split('-').reverse().join('/');
    const tipos = {tentativa:'Reserva tentativa', manual:'Bloquear fechas', fuera_servicio:'Fuera de servicio'};
    const permiso = codigo => window.haikuTienePermiso?.(codigo) === true;
    const nuevo = (tag, id, contenido) => {
        const el = document.createElement(tag);
        el.id = id;
        el.className = 'hca';
        el.innerHTML = contenido;
        document.body.append(el);
        return el;
    };
    const cerrar = '<button type="button" data-hca="cerrar" aria-label="Cerrar">×</button>';
    const menu = nuevo('section', 'hca-menu', `
        <header><div><strong></strong><small></small></div>${cerrar}</header>
        <div class="hca-total"><span></span><b></b></div>
        <div class="hca-opciones">
            <button type="button" data-hca="nueva">Crear una nueva reserva</button>
            <button type="button" data-hca="tentativa">Reserva tentativa</button>
            <button type="button" data-hca="bloqueo">Bloquear fechas</button>
            <button type="button" data-hca="fuera">Fuera de servicio</button>
        </div>
        <p role="alert"></p>`);
    menu.hidden = true;
    menu.setAttribute('role','dialog');
    menu.setAttribute('aria-label','Opciones de las fechas seleccionadas');
    const indicador = document.createElement('div');
    indicador.id = 'hca-marca';
    indicador.setAttribute('aria-hidden','true');
    const aviso = nuevo('div', 'hca-aviso', '<span role="status"></span>'+cerrar);
    aviso.hidden = true;
    const dialogo = nuevo('dialog','hca-dialogo','');
    dialogo.setAttribute('aria-labelledby','hca-titulo');
    let seleccion = null, destino = '', demora, pendiente, enviando = false;
    const boton = a => menu.querySelector('[data-hca="'+a+'"]');
    const fila = cabana => visor.querySelector('.hcl-fila[data-cabana="'+cabana+'"]');
    function avisar(mensaje, persistir = false) {
        clearTimeout(demora);
        aviso.firstElementChild.textContent = mensaje;
        aviso.hidden = !mensaje;
        if (mensaje && !persistir) demora = setTimeout(() => aviso.hidden = true, 4200);
    }
    function cancelar() {
        pendiente?.abort();
        pendiente = null;
        seleccion = null;
        destino = '';
        menu.hidden = true;
        indicador.remove();
        avisar('');
    }
    function anular() {
        cancelar();
        dialogo.close();
        dialogo.replaceChildren();
    }
    function cruce(cabana, desde, hasta) {
        return reservasCalendarioMes.some(r => String(r.numeroCabana) === cabana &&
            r.fechaIngreso < hasta && sumarDiasCalendario(r.fechaIngreso, Number(r.noches)) > desde);
    }
    function ubicar() {
        if (menu.hidden || !indicador.isConnected) return;
        const r = indicador.getBoundingClientRect();
        const {width, height} = menu.getBoundingClientRect();
        const x = r.left + r.width/2 - width/2;
        const y = r.top >= height + 16 ? r.top - height - 7 : r.bottom + 7;
        menu.style.left = Math.max(7, Math.min(x, innerWidth - width - 7)) + 'px';
        menu.style.top = Math.max(7, Math.min(y, innerHeight - height - 7)) + 'px';
    }
    function repintar() {
        if (!seleccion) return;
        const {cabana,desde,hasta} = seleccion;
        const pista = fila(cabana)?.querySelector('.hcl-pista');
        if (!pista) return;
        const primera = pista.firstElementChild.dataset.fecha;
        const fin = hasta || destino;
        const dif = (a,b) => (Date.parse(b) - Date.parse(a)) / 86400000;
        const largo = fin > desde ? dif(desde,fin) : 0.5;
        const pos = dif(primera, desde) + .5;
        const visibles = pista.querySelectorAll('.hcl-celda').length;
        if (pos + largo <= 0 || pos >= visibles) { indicador.remove(); return; }
        indicador.style.left = 'calc(var(--dia) * ' + Math.max(0,pos) + ')';
        indicador.style.width = 'calc(var(--dia) * ' + (Math.min(pos+largo,visibles)-Math.max(0,pos)) + ')';
        indicador.textContent = fin > desde ? largo + (largo===1 ? ' noche' : ' noches') : 'IN';
        indicador.classList.toggle('hca-invalido', fin > desde && cruce(cabana,desde,fin));
        if (indicador.parentElement !== pista) pista.append(indicador);
        ubicar();
    }
    function habilitar(ocupado) {
        const crear = permiso('reservas.crear');
        const bloquear = permiso('cabanas.bloquear');
        const accesos = {nueva:crear, tentativa:crear && bloquear, bloqueo:bloquear, fuera:bloquear};
        for (const [accion, permitido] of Object.entries(accesos)) {
            boton(accion).disabled = ocupado || !permitido;
            boton(accion).title = permitido ? '' : 'Tu cuenta no tiene permiso para esta acción';
        }
    }
    function opciones() {
        const {cabana,desde,hasta} = seleccion;
        const noches = calcularNochesBloqueoCalendario(desde,hasta);
        const tarifa = typeof catalogoCabanasReserva !== 'undefined' && catalogoCabanasReserva[cabana]?.precio;
        menu.querySelector('strong').textContent = 'Cabaña '+cabana+' · '+(noches === 1 ? '1 noche' : noches+' noches');
        menu.querySelector('small').textContent = fecha(desde)+'  →  '+fecha(hasta);
        menu.querySelector('.hca-total span').textContent = 'Total a tarifa base';
        menu.querySelector('.hca-total b').textContent = tarifa ? clp.format(noches * tarifa) : 'Por confirmar';
        menu.querySelector('p').textContent = '';
        habilitar(false);
        menu.hidden = false;
        avisar('');
        repintar();
        (menu.querySelector('.hca-opciones button:enabled') || boton('cerrar')).focus({preventScroll:true});
    }
    function seleccionar(celda) {
        if (dialogo.open || modoBloqueoCalendario) return;
        if (!menu.hidden) cancelar();
        const cabana = celda.closest('.hcl-fila').dataset.cabana;
        const iso = celda.dataset.fecha;
        if (!seleccion || cabana !== seleccion.cabana || iso < seleccion.desde) {
            cancelar();
            if (cruce(cabana,iso,sumarDiasCalendario(iso,1))) {
                avisar('La cabaña '+cabana+' no está disponible la noche del '+corta(iso)+'.');
                return;
            }
            seleccion = {cabana,desde:iso};
            avisar('Cabaña '+cabana+' · Ingreso '+corta(iso)+' · Elige la salida',true);
            repintar();
        } else if (iso === seleccion.desde) {
            cancelar();
        } else if (cruce(cabana,seleccion.desde,iso)) {
            destino = '';
            repintar();
            avisar('Hay una reserva o un bloqueo en el tramo. Elige otra salida.', true);
        } else {
            seleccion.hasta = iso;
            opciones();
        }
    }
    function abrirDialogo(titulo, contenido) {
        dialogo.innerHTML = '<header><strong id="hca-titulo"></strong>'+cerrar+'</header>'+contenido;
        dialogo.querySelector('strong').textContent = titulo;
        if (!dialogo.open) dialogo.showModal();
    }
    function formulario(tipo) {
        const {cabana,desde,hasta} = seleccion;
        menu.hidden = true;
        const espera = tipo === 'tentativa';
        abrirDialogo(tipos[tipo], `
            <form id="hca-form">
                <div class="hca-grid">
                    <label>Ingreso<input type="date" name="desde" required></label>
                    <label>Salida<input type="date" name="hasta" required></label>
                    <label class="hca-doble">Alojamiento<select name="cabana" required></select></label>
                    ${espera ? `
                    <label>Nombre<input name="nombre" autocomplete="off" maxlength="100" required></label>
                    <label>Apellido<input name="apellido" autocomplete="off" maxlength="100" required></label>
                    <label>Duración de la espera<input name="duracion" type="number" min="1" step="1" placeholder="Ej. 2" required></label>
                    <label>Unidad<select name="unidad"><option value="minutos">Minutos</option><option value="horas" selected>Horas</option><option value="dias">Días</option></select></label>
                    <small class="hca-doble" id="hca-vence"></small>
                    <label>Correo electrónico<input name="correo" type="email" maxlength="254" autocomplete="off" required></label>
                    <label>Teléfono<input name="telefono" type="tel" minlength="3" maxlength="40" autocomplete="off" required></label>`
                    : `<label class="hca-doble">Motivo<textarea name="motivo" maxlength="300" rows="3" required></textarea></label>`}
                </div>
                <p role="alert"></p>
                <footer><button type="button" data-hca="cerrar">Cancelar</button><button type="submit">Guardar</button></footer>
            </form>`);
        const form = dialogo.querySelector('form'), f = form.elements;
        f.desde.value = desde;
        f.hasta.value = hasta;
        for (const [n,tipo] of Object.entries(catalogoCabanasBloqueo)) {
            f.cabana.add(new Option('Cabaña '+n+' · '+tipo.replace(/\s+\d+$/,''),n,false,n === cabana));
        }
        const minutos = () => Number(f.duracion.value) * ({minutos:1,horas:60,dias:1440})[f.unidad.value];
        function actualizar() {
            f.hasta.min = f.desde.value ? sumarDiasCalendario(f.desde.value,1) : '';
            if (espera) {
                const d = new Date(Date.now() + minutos()*60000);
                form.querySelector('small').textContent = minutos() > 0 && Number.isFinite(d.getTime())
                    ? 'Se liberará automáticamente el '+fechaHora(d)+' (hora de Chile).'
                    : 'La espera comienza al guardar. Al vencer se libera la cabaña.';
            }
        }
        actualizar();
        form.addEventListener('input',actualizar);
        (espera ? f.nombre : f.motivo).focus({preventScroll:true});
        form.addEventListener('submit', async e => {
            e.preventDefault();
            if (enviando) return;
            const mensaje = form.querySelector('p');
            const c = f.cabana.value, a = f.desde.value, b = f.hasta.value;
            if (b <= a || !cabanaDisponibleParaBloqueo(c,a,b)) {
                mensaje.textContent = 'Revisa las fechas. La cabaña no está disponible en ese tramo.';
                return;
            }
            const campo = clave => f[clave]?.value.trim() || null;
            const payload = {
                p_cabana:Number(c), p_desde:a, p_hasta:b, p_tipo:tipo, p_motivo:campo('motivo'),
                p_nombre:campo('nombre'), p_apellido:campo('apellido'), p_correo:campo('correo'),
                p_telefono:campo('telefono'), p_minutos:espera ? minutos() : null
            };
            ocupado(true);
            mensaje.textContent = 'Guardando…';
            try {
                const { data, error } = await window.haikuSupabase.rpc('haiku_calendario_apartar_v1',payload);
                if (error || !data?.bloqueo_id) throw error || new Error('No se pudo guardar.');
                if (!form.isConnected) return;
                anular();
                try {
                    await refrescar();
                    avisar(tipos[tipo]+' · Cabaña '+c+' · '+corta(a)+' → '+corta(b)+
                        (data.vence_en ? ' · Vence '+fechaHora(data.vence_en) : ' · Guardado'));
                } catch (_) {
                    avisar('Guardado. No se pudo actualizar el calendario. Vuelve a abrirlo.', true);
                }
            } catch (err) {
                mensaje.textContent = err.message || 'No se pudo guardar. Comprueba la conexión.';
            } finally { ocupado(false); }
        });
    }
    function ocupado(valor) {
        enviando = valor;
        dialogo.querySelectorAll('button,input,select,textarea').forEach(el => el.disabled = valor);
    }
    function fechaHora(valor) {
        return new Date(valor).toLocaleString('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
    }
    async function refrescar() {
        const api = window.HAIKU_BLOQUEOS_CALENDARIO_SUPABASE_V1;
        if (!api) throw new Error('Falta conectar el calendario.');
        return api.refrescar();
    }
    async function iniciarReserva(datos, signal) {
        if (!window.HAIKU_CALENDARIO_NUEVA_V1) throw new Error('No se pudo cargar el formulario de reservas.');
        await window.HAIKU_CALENDARIO_NUEVA_V1.abrir({...datos, signal});
    }
    menu.addEventListener('click',async e => {
        const accion = e.target.closest('button')?.dataset.hca;
        if (!accion || !seleccion) return;
        if (accion === 'cerrar') return cancelar();
        if (accion !== 'nueva') return formulario(({tentativa:'tentativa',bloqueo:'manual',fuera:'fuera_servicio'})[accion]);
        habilitar(true);
        const operacion = pendiente = new AbortController();
        menu.querySelector('p').textContent = 'Comprobando disponibilidad…';
        try {
            await iniciarReserva(seleccion,operacion.signal);
            if (pendiente === operacion) cancelar();
        } catch (error) {
            if (pendiente !== operacion) return;
            menu.querySelector('p').textContent = error.message;
            habilitar(false);
            ubicar();
        }
    });
    async function revisarTentativa(id) {
        cancelar();
        window.HAIKU_CALENDARIO_FICHA_V1?.cerrar();
        abrirDialogo('Reserva tentativa','<div class="hca-datos" role="status">Consultando la espera…</div>');
        const caja = dialogo.querySelector('.hca-datos');
        try {
            const { data, error } = await window.haikuSupabase.rpc('haiku_calendario_espera_v1',{p_id:id});
            if (!caja.isConnected) return;
            if (error) throw error;
            if (!data) {
                caja.textContent = 'La espera ya no está activa. Se actualizará la disponibilidad.';
                await refrescar();
                return;
            }
            caja.innerHTML = '<strong></strong><span></span><span></span><span></span><b></b><p role="alert"></p>';
            const lineas = [
                data.nombre+' '+data.apellido,
                'Cabaña '+data.cabana+' · '+fecha(data.desde)+' → '+fecha(data.hasta),
                data.correo, data.telefono, 'Vence el '+fechaHora(data.vence_en)+' (Chile)'
            ];
            lineas.forEach((texto,i) => caja.children[i].textContent = texto);
            if (!permiso('cabanas.liberar')) return;
            const pie = document.createElement('footer');
            pie.innerHTML = '<button type="button" data-hca="liberar">Liberar</button>' +
                (permiso('reservas.crear') ? '<button type="button" class="hca-principal" data-hca="pasar">Preparar reserva</button>' : '');
            dialogo.append(pie);
            pie.addEventListener('click', e => {
                const accion = e.target.closest('button')?.dataset.hca;
                if (!accion || enviando) return;
                if (accion === 'cerrar') return;
                const pasar = accion === 'pasar' || accion === 'continuar';
                const texto = caja.querySelector('p');
                if (accion === 'pasar' || accion === 'liberar') {
                    texto.textContent = pasar
                        ? 'Se liberará la espera antes de abrir el formulario. La reserva solo queda hecha cuando la guardes. Otra persona podría ocupar las fechas entretanto.'
                        : 'Se liberará la cabaña y se eliminarán los datos de esta espera.';
                    pie.innerHTML = '<button type="button" data-hca="cerrar">Cancelar</button><button class="hca-principal" type="button"></button>';
                    pie.lastElementChild.dataset.hca = pasar ? 'continuar' : 'confirmar';
                    pie.lastElementChild.textContent = pasar ? 'Liberar y abrir reserva' : 'Confirmar liberación';
                    return;
                }
                liberar();
                async function liberar() {
                    ocupado(true);
                    let liberada = false;
                    try {
                        const {data:resultado,error} = await window.haikuSupabase.rpc('haiku_liberar_bloqueo_calendario',{p_bloqueo_id:id});
                        if (error || !resultado) throw error || new Error('No se pudo comprobar la liberación.');
                        liberada = true;
                        await refrescar();
                        if (!caja.isConnected) return;
                        if (resultado.ya_liberado) {
                            anular();
                            avisar('La espera ya se había liberado. Revisa el calendario.');
                            return;
                        }
                        if (pasar) {
                            dialogo.close();
                            await iniciarReserva({cabana:String(data.cabana),desde:data.desde,hasta:data.hasta,contacto:data});
                        }
                        anular();
                        if (!pasar) avisar('Espera liberada.');
                    } catch (err) {
                        if (liberada) {
                            anular();
                            avisar('Espera liberada. '+(err.message || 'Revisa la disponibilidad antes de continuar.'),true);
                        } else texto.textContent = err.message || 'No se pudo liberar la espera.';
                    } finally { ocupado(false); }
                }
            });
        } catch (err) { caja.textContent = err.message || 'No se pudo consultar la espera.'; }
    }

    // El módulo de bloqueos ya procesa los bloqueos habituales por captura en document.
    document.addEventListener('click',e => {
        const reserva = e.target.closest('#calendario-linea [data-tipo-bloqueo="tentativa"]');
        if (!reserva || modoBloqueoCalendario) return;
        const id = reserva.dataset.reservaId.match(/^BLQ-SB-([a-f0-9-]{36})-CAB-/i)?.[1];
        if (!id) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        revisarTentativa(id);
    },true);
    dialogo.addEventListener('click', e => {
        if (!enviando && e.target.closest('[data-hca="cerrar"]')) anular();
    });
    dialogo.addEventListener('cancel', e => { e.preventDefault(); if (!enviando) anular(); });
    aviso.querySelector('button').addEventListener('click', cancelar);
    document.addEventListener('pointerdown', e => {
        if (!seleccion || dialogo.open || menu.contains(e.target) || aviso.contains(e.target)) return;
        if (!menu.hidden || !raiz.contains(e.target)) cancelar();
    },true);
    document.addEventListener('keydown',e => {
        if (e.key === 'Escape' && (seleccion || !aviso.hidden) && !dialogo.open) {
            e.preventDefault();
            cancelar();
        }
    });
    visor.addEventListener('click', e => {
        if (e.target.closest('.calendario-reserva-barra,.hcl-dia')) cancelar();
    },true);
    visor.addEventListener('keydown', e => {
        const celda = e.target.closest('.hcl-celda');
        if (!celda) return;
        if (['Enter',' '].includes(e.key)) {
            e.preventDefault();
            celda.click();
            return;
        }
        const mover = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-1, ArrowDown:1}[e.key];
        if (!mover) return;
        e.preventDefault();
        const horizontal = ['ArrowLeft','ArrowRight'].includes(e.key);
        const proxima = horizontal ? (mover < 0 ? celda.previousElementSibling : celda.nextElementSibling) :
            fila(Number(celda.closest('.hcl-fila').dataset.cabana)+mover)?.querySelector('[data-fecha="'+celda.dataset.fecha+'"]');
        if (proxima?.matches('.hcl-celda')) proxima.focus();
    });
    function previsualizar(e) {
        if (!seleccion || seleccion.hasta || visor.classList.contains('hcl-arrastrando')) return;
        const c = e.target.closest('.hcl-celda');
        const nueva = c && c.closest('.hcl-fila').dataset.cabana === seleccion.cabana ? c.dataset.fecha : '';
        if (nueva === destino) return;
        destino = nueva;
        repintar();
    }
    visor.addEventListener('pointerover',previsualizar);
    visor.addEventListener('focusin',previsualizar);
    visor.addEventListener('scroll',() => { if (!menu.hidden) ubicar(); }, {passive:true});
    window.addEventListener('resize',ubicar);
    window.addEventListener('haiku:privacidad-cambio', e => { if (e.detail?.bloqueada) anular(); });
    window.addEventListener('haiku:auth-ready',anular);
    document.addEventListener('click',e => {
        if (e.target.closest('[data-calendar-mode],[data-seccion],.hcl-vistas,#activar-bloqueo-calendario')) cancelar();
    });
    new ResizeObserver(() => {
        if (!visor.clientWidth && !dialogo.open && seleccion) cancelar();
    }).observe(visor);
    window.HAIKU_CALENDARIO_ACCIONES_V1 = Object.freeze({seleccionar,repintar});
})();
