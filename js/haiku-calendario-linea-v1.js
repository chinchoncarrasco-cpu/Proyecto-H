// Calendario de reservas. Los datos, las fichas y los bloqueos siguen en calendario.js.
(() => {
    'use strict';
    const raiz = document.getElementById('calendario-linea');
    if (!raiz) return;
    const seccion = raiz.closest('#seccion-calendario');
    const vistas = seccion.querySelector('.hcl-vistas');
    const visor = raiz.querySelector('.hcl-scroll');
    const fecha = raiz.querySelector('input[type="date"]');
    const detalle = raiz.querySelector('.hcl-detalle');
    const boton = nombre => seccion.querySelector('[data-hcl="' + nombre + '"]');
    const anchos = [64, 80, 100, 128, 160];
    const dias = 105, margen = 35;
    const nombres = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const mesTexto = new Intl.DateTimeFormat('es-CL', { month: 'long', timeZone: 'UTC' });
    const CLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
    // Días civiles, sin restar horas locales. En Chile el cambio de hora altera la duración del día.
    const dia = iso => Date.parse(iso + 'T00:00:00Z') / 86400000;
    const aISO = n => new Date(n * 86400000).toISOString().slice(0, 10);
    const breve = iso => iso.split('-').reverse().join('/');
    function hoyLocal() {
        const d = new Date();
        return aISO(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
    }
    const minimo = dia(fecha.min), maximo = dia(fecha.max);
    const limitar = n => Math.max(minimo, Math.min(maximo, n));
    let activa = true, ancho = 1, tarifas = true, origen = null, foco = null, desplazamiento = 0;
    let reservas = [], porBarra = new WeakMap(), timer;
    let columnasPrevias = 2, versionTabla = '', rangoPintado = '';
    const fechaTexto = raiz.querySelector('.hcl-fecha span');
    const balance = raiz.querySelector('.hcl-balance');
    const encabezado = document.querySelector('.sites-shell-topbar');
    if (encabezado) {
        const medir = () => seccion.style.setProperty('--hcl-nav', encabezado.offsetHeight + 'px');
        new ResizeObserver(medir).observe(encabezado);
        medir();
    }
    const anchoDia = () => anchos[ancho];

    function crear(tipo, clase, texto) {
        const el = document.createElement(tipo);
        el.className = clase;
        if (tipo === 'button') el.type = 'button';
        if (texto != null) el.textContent = texto;
        return el;
    }

    function calcularFilas(numeros) {
        const filas = new Map(numeros.map(n => [n, { barras: [], finales: [], ocupacion: new Map() }]));
        for (const r of reservas) {
            const fila = filas.get(String(r.numeroCabana));
            const entrada = dia(r.fechaIngreso);
            const salida = entrada + (r.esFullDay ? 1 : Number(r.noches));
            if (!fila || !Number.isInteger(salida) || salida <= entrada) continue;
            // El punto medio es la frontera visual entre la salida y la próxima entrada.
            // Un Full Day queda dentro de su propia fecha, sin prolongarse al día siguiente.
            const inicio = entrada + (r.esFullDay ? 0 : 0.5);
            const fin = salida + (r.esFullDay ? 0 : 0.5);
            if (fin <= origen || inicio >= origen + dias) continue;
            for (let n = Math.max(entrada, origen); n < Math.min(salida, origen + dias); n++) {
                const tipo = r.esBloqueo ? 'Bloqueada' : r.esFullDay ? 'Full Day' : 'Ocupada';
                if (tipo === 'Ocupada' || !fila.ocupacion.has(n)) fila.ocupacion.set(n, tipo);
            }
            const libre = fila.finales.findIndex(anterior => anterior <= inicio);
            const carril = libre < 0 ? fila.finales.length : libre;
            fila.finales[carril] = fin;
            fila.barras.push({ r, inicio, fin, carril, salida: r.esFullDay ? r.fechaIngreso : aISO(salida) });
        }
        return filas;
    }

    function infoReserva({ r, salida }) {
        const nombre = r.esBloqueo ? (r.motivoBloqueo || 'Bloqueo') : r.titular;
        const periodo = r.esFullDay ? 'Full Day · ' + breve(r.fechaIngreso)
            : (r.esBloqueo ? 'Desde ' : 'Ingreso ') + breve(r.fechaIngreso)
                + (r.esBloqueo ? ' · Hasta ' : ' · Salida ') + breve(salida);
        const noches = r.esFullDay ? '' : ' · ' + r.noches + (r.noches === 1 ? ' noche' : ' noches');
        return [nombre + ' · Cabaña ' + r.numeroCabana, periodo + noches];
    }

    function barraReserva(datos) {
        const { r, inicio, fin, carril, salida } = datos;
        const barra = crear('button', 'calendario-reserva-barra');
        barra.dataset.reservaId = r.reservaId;
        barra.dataset.estadiaId = r.estadiaId || '';
        barra.dataset.cabana = r.numeroCabana;
        barra.dataset.ingreso = r.fechaIngreso;
        barra.dataset.salida = salida;
        if (r.esFullDay) {
            barra.dataset.haikuFullday = '1';
            barra.classList.add('cal-reserva-fullday');
        }
        if (r.esBloqueo) {
            barra.classList.add('calendario-bloqueo-barra', 'cal-reserva-bloqueada');
            barra.dataset.tipoBloqueo = r.tipoBloqueo || 'manual';
        }
        const izquierda = Math.max(inicio, origen), derecha = Math.min(fin, origen + dias);
        const corte = r.esFullDay ? 0 : 5;
        const a = inicio < origen ? 0 : corte, b = fin > origen + dias ? 0 : corte;
        barra.style.left = ((izquierda - origen) * anchoDia() - a + 1) + 'px';
        barra.style.width = ((derecha - izquierda) * anchoDia() + a + b - 2) + 'px';
        barra.style.setProperty('--inicio', 2 * a + 'px');
        barra.style.setProperty('--fin', 2 * b + 'px');
        barra.style.setProperty('--carril', carril);
        barra.setAttribute('aria-label', infoReserva(datos).join('. '));
        barra.append(crear('span', 'sites-calendario-barra-titular',
            (r.esFullDay ? 'Full Day · ' : '') + (r.esBloqueo ? r.motivoBloqueo || 'Bloqueada' : r.titular)));
        porBarra.set(barra, datos);
        return barra;
    }

    function actualizarBalance() {
        const n = foco;
        const seleccion = aISO(n);
        const entradas = reservas.filter(r => !r.esBloqueo && !r.esFullDay && r.fechaIngreso === seleccion).length;
        const salidas = reservas.filter(r => !r.esBloqueo && !r.esFullDay && dia(r.fechaIngreso) + r.noches === n).length;
        const visitas = reservas.filter(r => r.esFullDay && r.fechaIngreso === seleccion).length;
        fechaTexto.textContent = breve(seleccion);
        const nombre = new Date(n * 86400000).toLocaleDateString('es-CL', {
            weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'
        });
        balance.replaceChildren(crear('strong', '', nombre),
            crear('span', '', entradas + (entradas === 1 ? ' ingreso' : ' ingresos')),
            crear('span', '', salidas + (salidas === 1 ? ' salida' : ' salidas')));
        if (visitas) balance.append(crear('span', '', visitas + ' Full Day'));
    }

    function construir(catalogo, hoy) {
        detalle.hidden = true;
        porBarra = new WeakMap();
        const numeros = Object.keys(catalogoCabanasBloqueo);
        const filas = calcularFilas(numeros);
        const conTarifas = numeros.some(n => catalogo[n]?.precio > 0);
        boton('tarifas').hidden = !conTarifas;
        raiz.classList.toggle('hcl-tarifas', tarifas && conTarifas);
        raiz.classList.toggle('hcl-compacta', ancho === 0);
        raiz.style.setProperty('--dia', anchoDia() + 'px');
        raiz.style.setProperty('--pista', dias * anchoDia() + 'px');
        const tabla = crear('div', 'hcl-tabla');
        const cabecera = crear('div', 'hcl-cabecera');
        const meses = crear('div', 'hcl-meses');
        const fechas = crear('div', 'hcl-fechas');
        const pie = crear('div', 'hcl-pie');
        const esquina = crear('div', 'hcl-rotulo');
        esquina.append(crear('strong', '', 'Cabañas'), crear('small', '', 'Ocupación'));
        meses.append(crear('div', 'hcl-rotulo', 'Mes'));
        fechas.append(esquina);
        const resumen = crear('div', 'hcl-rotulo');
        resumen.append(crear('strong', '', 'Disponibles'), crear('small', '', 'De ' + numeros.length + ' cabañas'));
        pie.append(resumen);
        let grupo, inicioMes;
        const columnas = [];
        for (let n = origen; n < origen + dias; n++) {
            const iso = aISO(n);
            const d = new Date(n * 86400000);
            const numero = d.getUTCDate(), semana = d.getUTCDay();
            if (!grupo || numero === 1) {
                inicioMes = n;
                grupo = crear('div', 'hcl-mes');
                grupo.append(crear('span', '', mesTexto.format(d) + ' ' + d.getUTCFullYear()));
                meses.append(grupo);
            }
            grupo.style.width = (n - inicioMes + 1) * anchoDia() + 'px';
            const clases = (semana === 0 || semana === 6 ? ' hcl-finde' : '')
                + (iso === hoy ? ' hcl-hoy' : '') + (numero === 1 ? ' hcl-inicio-mes' : '');
            const tipos = numeros.map(i => filas.get(i).ocupacion.get(n));
            const ocupadas = tipos.filter(t => t === 'Ocupada').length;
            const libres = tipos.filter(t => !t).length;
            const porcentaje = Math.round(100 * ocupadas / numeros.length) + '%';
            const rotulo = nombres[semana] + ' ' + numero;
            const cab = crear('button', 'hcl-dia' + clases);
            cab.dataset.fecha = iso;
            cab.tabIndex = n === foco ? 0 : -1;
            if (iso === hoy) cab.setAttribute('aria-current', 'date');
            cab.append(crear('strong', '', rotulo), crear('small', '', porcentaje));
            cab.title = breve(iso) + ' · ' + ocupadas + ' de ' + numeros.length + ' ocupadas por noche · ' + libres + ' disponibles. Abrir Resumen';
            cab.setAttribute('aria-label', cab.title);
            fechas.append(cab);
            const total = crear('div', 'hcl-total' + clases);
            total.append(crear('small', '', rotulo), crear('strong', '', libres));
            pie.append(total);
            columnas.push({ n, iso, clases });
        }
        cabecera.append(meses, fechas);
        tabla.append(cabecera);

        for (const [numero, fila] of filas) {
            const linea = crear('div', 'hcl-fila');
            linea.dataset.cabana = numero;
            const rotulo = crear('div', 'hcl-rotulo');
            const tipo = catalogoCabanasBloqueo[numero].replace(/\s+\d+$/, '');
            rotulo.append(crear('strong', '', 'Cabaña ' + numero), crear('small', '', tipo));
            const pista = crear('div', 'hcl-pista');
            pista.style.setProperty('--carriles', Math.max(1, fila.finales.length));
            const precio = catalogo[numero]?.precio;
            const base = precio > 0 ? CLP.format(precio) : '—';
            for (const { n, iso, clases } of columnas) {
                const celda = crear('div', 'hcl-celda' + clases);
                celda.dataset.fecha = iso;
                celda.setAttribute('role', 'button');
                celda.tabIndex = n === foco ? 0 : -1;
                const uso = fila.ocupacion.get(n);
                celda.title = 'Cabaña ' + numero + ' · ' + breve(iso) + ' · ' + (uso || 'Disponible')
                    + (conTarifas && precio > 0 ? ' · Tarifa base ' + base : '');
                celda.setAttribute('aria-label', celda.title);
                if (conTarifas) {
                    const precioDia = crear('span', 'hcl-precio');
                    precioDia.append(crear('b', uso ? 'hcl-no-disponible' : '', uso ? '0' : '1'), base);
                    celda.append(precioDia);
                }
                pista.append(celda);
            }
            for (const barra of fila.barras) pista.append(barraReserva(barra));
            linea.append(rotulo, pista);
            tabla.append(linea);
        }
        tabla.append(pie);
        const previo = visor.scrollTop;
        visor.replaceChildren(tabla);
        visor.scrollTop = previo;
        visor.scrollLeft = desplazamiento;
        rangoPintado = '';
        window.HAIKU_CALENDARIO_ACCIONES_V1?.repintar();
    }

    function pintarRango() {
        if (!activa) return;
        const desde = modoBloqueoCalendario && fechaInicioBloqueoCalendario;
        const hasta = fechaFinBloqueoCalendario;
        const clave = [modoBloqueoCalendario, desde, hasta].join('|');
        if (rangoPintado === clave || (!modoBloqueoCalendario && !rangoPintado)) return;
        rangoPintado = clave;
        visor.querySelectorAll('.hcl-dia, .hcl-celda').forEach(el => {
            const iso = el.dataset.fecha;
            el.classList.toggle('hcl-rango', Boolean(desde && (iso === desde || (iso > desde && iso < hasta))));
            el.classList.toggle('hcl-limite', Boolean(desde && iso === hasta));
        });
        visor.querySelectorAll('.calendario-reserva-barra').forEach(el => el.disabled = modoBloqueoCalendario);
    }

    function guardarFecha() {
        const [a, m] = fecha.value.split('-').map(Number);
        fechaCalendario = new Date(a, m - 1, 1);
        fechaCalendarioSeleccionadaMovil = fecha.value;
        guardarContextoFechas();
    }

    function previas() {
        const espacio = visor.clientWidth - (visor.querySelector('.hcl-rotulo')?.offsetWidth || 0);
        return Math.min(2, Math.max(0, Math.floor((espacio / anchoDia() - 1) / 2)));
    }

    function situar(n) {
        foco = limitar(n);
        fecha.value = aISO(foco);
        origen = Math.max(minimo, Math.min(maximo - dias + 1, foco - margen));
        desplazamiento = Math.max(0, (foco - origen - columnasPrevias) * anchoDia());
    }

    function ir(n) {
        if (!Number.isInteger(n)) return;
        clearTimeout(timer);
        columnasPrevias = previas();
        situar(n);
        guardarFecha();
        generarCalendario();
    }

    function pintar(datos) {
        if (!activa) return false;
        reservas = datos;
        const mesActual = fechaCalendario.getFullYear() + '-' + String(fechaCalendario.getMonth() + 1).padStart(2, '0');
        const elegida = fechaCalendarioSeleccionadaMovil.startsWith(mesActual + '-')
            ? fechaCalendarioSeleccionadaMovil : mesActual + '-01';
        if (foco === null || aISO(foco) !== elegida) situar(dia(elegida));
        raiz.hidden = false;
        vistas.hidden = false;
        seccion.classList.add('hcl-activa');
        const catalogo = typeof catalogoCabanasReserva === 'undefined' ? {} : catalogoCabanasReserva;
        const hoy = hoyLocal();
        // Evita reemplazar nodos, foco y desplazamiento durante sincronizaciones sin cambios.
        // Los estados canónicos se siguen aplicando sobre las barras que ya existen.
        const version = JSON.stringify([origen, ancho, hoy, catalogo, datos]);
        if (version !== versionTabla) {
            construir(catalogo, hoy);
            versionTabla = version;
        } else if (visor.clientWidth && visor.scrollLeft !== desplazamiento) {
            visor.scrollLeft = desplazamiento;
        }
        actualizarBalance();
        return true;
    }

    // El panel arranca oculto. Al abrirlo o dividir la pantalla mantenemos visible la fecha elegida.
    new ResizeObserver(() => {
        if (!activa || !visor.clientWidth || !visor.firstElementChild) return;
        const nuevas = previas();
        desplazamiento = Math.max(0, desplazamiento + (columnasPrevias - nuevas) * anchoDia());
        columnasPrevias = nuevas;
        visor.scrollLeft = desplazamiento;
    }).observe(visor);

    visor.addEventListener('scroll', () => {
        detalle.hidden = true;
        if (!activa || !visor.clientWidth || Math.abs(visor.scrollLeft - desplazamiento) < 1) return;
        desplazamiento = visor.scrollLeft;
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!activa || !visor.clientWidth) return;
            const previo = foco;
            const inicio = desplazamiento / anchoDia();
            foco = limitar(origen + Math.round(inicio) + columnasPrevias);
            fecha.value = aISO(foco);
            guardarFecha();
            // Desplazar la ventana de fechas antes de agotar el margen, sin saltar al inicio de mes.
            if ((inicio < 9 && origen > minimo) ||
                (inicio + visor.clientWidth / anchoDia() > dias - 9 && origen + dias <= maximo)) {
                const posicion = origen + inicio;
                situar(foco);
                desplazamiento = Math.max(0, Math.round((posicion - origen) * anchoDia()));
                generarCalendario();
            } else if (previo !== foco) {
                actualizarBalance();
                for (const iso of [aISO(previo), aISO(foco)]) {
                    visor.querySelectorAll('[data-fecha="' + iso + '"]').forEach(el => {
                        el.tabIndex = iso === fecha.value ? 0 : -1;
                    });
                }
            }
        }, 140);
    }, { passive: true });

    vistas.addEventListener('click', e => {
        const accion = e.target.closest('[data-hcl]')?.dataset.hcl;
        if (!accion || activa === (accion === 'linea')) return;
        activa = !activa;
        document.querySelector('.calendario-panel-dia')?.remove();
        clearTimeout(timer);
        detalle.hidden = true;
        boton('linea').setAttribute('aria-pressed', String(activa));
        boton('mes').setAttribute('aria-pressed', String(!activa));
        seccion.classList.toggle('hcl-activa', activa);
        raiz.hidden = !activa;
        if (!activa) {
            visor.replaceChildren();
            foco = null;
            versionTabla = '';
        }
        generarCalendario();
    });

    raiz.querySelector('.hcl-herramientas').addEventListener('click', e => {
        const accion = e.target.closest('[data-hcl]')?.dataset.hcl;
        if (accion === 'hoy') ir(dia(hoyLocal()));
        if (accion === 'anterior') ir(foco - 7);
        if (accion === 'siguiente') ir(foco + 7);
        if (accion === 'tarifas') {
            tarifas = !tarifas;
            boton('tarifas').setAttribute('aria-pressed', String(tarifas));
            raiz.classList.toggle('hcl-tarifas', tarifas);
        }
        if (accion === 'menos' || accion === 'mas') {
            ancho = Math.max(0, Math.min(anchos.length - 1, ancho + (accion === 'mas' ? 1 : -1)));
            boton('menos').disabled = ancho === 0;
            boton('mas').disabled = ancho === anchos.length - 1;
            ir(foco);
        }
    });
    fecha.addEventListener('click', () => {
        // El selector de fecha también se puede abrir tocando el texto en pantallas estrechas.
        try { fecha.showPicker?.(); } catch (_) {}
    });
    fecha.addEventListener('change', () => {
        if (fecha.value && fecha.validity.valid) ir(dia(fecha.value));
        else fecha.value = aISO(foco);
    });
    visor.addEventListener('click', e => {
        const barra = e.target.closest('.calendario-reserva-barra');
        if (barra) {
            detalle.hidden = true;
            const datos = porBarra.get(barra);
            if (!modoBloqueoCalendario && datos && !datos.r.esBloqueo) {
                if (!window.HAIKU_CALENDARIO_FICHA_V1?.abrir(datos.r, barra)) {
                    abrirReservaCalendario(datos.r, barra);
                }
            }
            return;
        }
        const iso = e.target.closest('[data-fecha]')?.dataset.fecha;
        if (!iso) return;
        if (modoBloqueoCalendario) {
            seleccionarFechaBloqueoCalendario(iso);
            return;
        }
        const celda = e.target.closest('.hcl-celda');
        if (celda && window.HAIKU_CALENDARIO_ACCIONES_V1) {
            window.HAIKU_CALENDARIO_ACCIONES_V1.seleccionar(celda);
            return;
        }
        const [a, m, d] = iso.split('-').map(Number);
        seleccionarDia(a, m - 1, d, iso);
    });
    visor.addEventListener('keydown', e => {
        if (e.key === 'Escape') detalle.hidden = true;
        if (!e.target.matches('.hcl-dia') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        const nuevo = e.key === 'ArrowLeft' ? e.target.previousElementSibling : e.target.nextElementSibling;
        if (nuevo?.matches('.hcl-dia')) {
            nuevo.focus({ preventScroll: true });
            const x = nuevo.getBoundingClientRect(), contenedor = visor.getBoundingClientRect();
            if (x.left < contenedor.left + visor.querySelector('.hcl-rotulo').offsetWidth) visor.scrollLeft -= anchoDia();
            if (x.right > contenedor.right) visor.scrollLeft += anchoDia();
        }
    });

    function mostrarDetalle(e) {
        const barra = e.target.closest('.calendario-reserva-barra');
        if (!barra || modoBloqueoCalendario || e.pointerType === 'touch' ||
            visor.classList.contains('hcl-arrastrando') || document.getElementById('hcl-ficha')) return;
        const [nombre, periodo] = infoReserva(porBarra.get(barra));
        const estados = { confirmada: 'Confirmada', pendiente: 'Pendiente', hospedada: 'Hospedado', checked_out: 'Check-out' };
        const estado = estados[barra.dataset.haikuEstadoCanonico];
        detalle.replaceChildren(crear('strong', '', nombre + (estado ? ' · ' + estado : '')), crear('span', '', periodo));
        detalle.hidden = false;
        const rect = barra.getBoundingClientRect();
        const x = e.clientX || rect.left + rect.width / 2;
        detalle.style.left = Math.max(6, Math.min(x - detalle.offsetWidth / 2, innerWidth - detalle.offsetWidth - 6)) + 'px';
        detalle.style.top = (rect.top > detalle.offsetHeight + 12 ? rect.top - detalle.offsetHeight - 6 : rect.bottom + 6) + 'px';
    }
    visor.addEventListener('pointerover', mostrarDetalle);
    visor.addEventListener('focusin', mostrarDetalle);
    visor.addEventListener('pointerout', () => detalle.hidden = true);
    visor.addEventListener('focusout', () => detalle.hidden = true);
    document.addEventListener('DOMContentLoaded', () => {
        if (activa && boton('tarifas').hidden && typeof catalogoCabanasReserva !== 'undefined') generarCalendario();
    }, { once: true });

    window.HAIKU_CALENDARIO_LINEA_V1 = Object.freeze({ pintar, pintarRango });
})();
