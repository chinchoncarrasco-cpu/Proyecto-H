/* Pendientes del Libro. Las filas se reciben tras la revalidación,
   nunca se guardan en el DOM de la conversación ni en almacenamiento web. */
(function (root) {
    'use strict';
    const doc = root.document;
    const estilos = `
#haku-bubble-abrir{
    position:fixed;z-index:3;right:55px;bottom:10px;display:grid;place-items:center;
    width:28px;height:28px;padding:0;cursor:pointer;border-radius:50%;
    border:1px solid var(--cereza-linea-fuerte);background:var(--cereza-superficie);
    color:var(--cereza-acento);box-shadow:0 2px 7px #21151b36
}
#haku-bubble-abrir::after{content:"";position:absolute;inset:-6px -1px -5px -7px;border-radius:50%}
#haku-bubble-abrir:hover,body:has(#haku-bubble-manual) #haku-bubble-abrir{
    background:var(--cereza-seleccion);border-color:currentColor
}
#haku-bubble-abrir:focus-visible{outline:2px solid var(--cereza-acento);outline-offset:2px}
#haiku-asistente-boton[aria-expanded="true"] + #haku-bubble-abrir,
html[data-haku-mobile-assistant="1"] #haku-bubble-abrir{display:none}
@media(max-width:600px){#haku-bubble-abrir{right:49px;bottom:6px}}
#haku-bubble-manual .haku-libro-auto__marca{display:flex;align-items:center;gap:6px;padding:4px 7px 4px 12px}
#haku-bubble-manual button.hm-cerrar{margin-left:auto;min-width:34px;padding:0;font-size:20px;border:none;background:transparent}
#haku-bubble-manual button.hm-cerrar:hover{background:var(--cereza-seleccion)}
#haku-bubble-manual .haku-libro-auto__cuerpo{padding-block:11px;gap:4px}
#haku-bubble-manual button[hidden]{display:none}
#haku-bubble-manual button{min-height:34px}
#haku-bubble-manual .haku-libro-auto__acciones{align-items:center}
#haku-bubble-manual .haku-libro-auto__acciones button:last-child{margin-left:auto}
#haku-bubble-manual .hm-parcial{color:var(--cereza-dorado)}
#haku-bubble-manual .hm-linea{border-top:1px solid var(--aviso-borde);padding-top:4px}
#haiku-asistente-boton:has(.haku-memoria-insignia){overflow:visible!important}
#haiku-asistente-boton .haku-memoria-insignia{
    position:absolute;z-index:2;right:-5px;top:-5px;pointer-events:none;
    display:grid;place-items:center;min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;
    font:bold 11px/1 system-ui;letter-spacing:normal;border-radius:12px;
    background:var(--cereza-superficie);color:var(--cereza-acento);
    border:1px solid var(--cereza-acento);box-shadow:0 1px 4px #19061521
}
#haiku-asistente-panel .haku-memoria-acceso{
    display:block;min-height:25px;margin:1px 0 0;padding:0;max-width:100%;border:0;
    border-radius:3px;background:none;color:var(--cereza-acento);cursor:pointer;
    font-family:inherit;font-size:12px;font-weight:600;line-height:1.2;
    text-align:left;white-space:normal;overflow-wrap:anywhere
}
#haiku-asistente-panel .haku-memoria-acceso:hover{text-decoration:underline}
#haiku-asistente-panel .haku-memoria-acceso:disabled{cursor:default;color:var(--cereza-secundario)}
#haku-memoria{
    position:absolute;inset:auto 0 0;z-index:5;display:flex;flex-direction:column;
    min-width:0;min-height:0;overflow:hidden;overflow-wrap:anywhere;isolation:isolate;
    background:var(--cereza-superficie);color:var(--cereza-texto);font-size:14px;line-height:1.4
}
#haku-memoria .hm-barra,#haku-memoria .hm-pie{
    display:flex;align-items:center;gap:8px;padding:8px 12px;
    background:var(--cereza-superficie);border-bottom:1px solid var(--cereza-linea)
}
#haku-memoria .hm-barra{padding-block:4px}
#haku-memoria .hm-barra button{flex:none;margin-left:auto;min-height:32px;padding:5px 8px}
#haku-memoria .hm-pie{
    border-bottom:0;border-top:1px solid var(--cereza-linea);
    padding-bottom:max(10px,env(safe-area-inset-bottom));justify-content:flex-end
}
#haku-memoria button{
    background:var(--cereza-superficie);color:var(--cereza-texto);border:1px solid var(--cereza-linea-fuerte);
    padding:6px 11px;cursor:pointer;border-radius:7px;min-height:36px;font-size:13px;font-weight:600;line-height:1.2
}
#haku-memoria .hm-principal{background:var(--cereza-primario);color:var(--cereza-sobre-primario);border-color:var(--cereza-primario)}
#haku-memoria button:hover:not(:disabled){box-shadow:inset 0 0 0 1px var(--cereza-acento)}
#haku-memoria button:disabled{cursor:default;color:var(--cereza-secundario);background:var(--cereza-relieve);border-color:var(--cereza-linea)}
#haku-memoria .hm-lista{flex:1;overflow:auto;overscroll-behavior:contain;min-height:0;padding:0 12px 8px}
#haku-memoria .hm-sinc{margin:0;color:var(--cereza-secundario);font-size:12px;line-height:1.35}
#haku-memoria .hm-sinc time{white-space:nowrap;font-variant-numeric:tabular-nums}
#haku-memoria .hm-sinc span{display:block;margin-top:3px;color:var(--cereza-dorado)}
#haku-memoria details{border:1px solid var(--cereza-linea);border-radius:9px;margin-top:8px}
#haku-memoria summary{padding:8px 10px;cursor:pointer;border-radius:8px;font-weight:650}
#haku-memoria .hm-revisar summary{color:var(--cereza-dorado);background:var(--cereza-dorado-fondo)}
#haku-memoria .hm-listos summary{color:var(--cereza-verde);background:var(--cereza-verde-fondo)}
#haku-memoria details[open]>summary{border-radius:8px 8px 0 0}
#haku-memoria .hm-fila{
    display:flex;align-items:flex-start;gap:9px;padding:6px 10px;margin:0;border-top:1px solid var(--cereza-linea);
    font-size:13px;font-weight:400;color:inherit
}
#haku-memoria label.hm-fila{cursor:pointer}
#haku-memoria label.hm-fila:hover{background:var(--cereza-relieve)}
#haku-memoria label.hm-fila:has(:checked){background:var(--cereza-seleccion)}
#haku-memoria .hm-fila:last-child{border-radius:0 0 8px 8px}
#haku-memoria input[type=checkbox]{flex:none;width:17px;height:17px;margin:1px 0 0;cursor:pointer;accent-color:var(--cereza-primario)}
html[data-haiku-tema="oscuro"] #haku-memoria input[type=checkbox]{color-scheme:dark;accent-color:var(--cereza-acento)}
#haku-memoria input:focus-visible{outline:2px solid var(--cereza-acento);outline-offset:2px}
#haku-memoria .hm-datos{display:grid;min-width:0;gap:1px;flex:1}
#haku-memoria .hm-reserva{display:flex;align-items:baseline;justify-content:space-between;gap:0 8px;flex-wrap:wrap}
#haku-memoria .hm-meta{color:var(--cereza-secundario);font-size:12px;font-variant-numeric:tabular-nums}
#haku-memoria .hm-lote{padding-block:8px;font-size:12px}
#haku-memoria .hm-aviso,#haku-memoria .hm-vacio{margin:12px 0;padding:10px;border-radius:7px}
#haku-memoria .hm-aviso{background:var(--cereza-dorado-fondo);color:var(--cereza-dorado)}
#haku-memoria .hm-vacio{text-align:center;color:var(--cereza-secundario)}
@media (max-width:480px){
    #haku-memoria .hm-barra,#haku-memoria .hm-pie{padding-inline:10px;gap:6px}
    #haku-memoria .hm-lista{padding-inline:9px}
    #haku-memoria .hm-fila,#haku-memoria summary{padding-inline:8px;gap:8px}
    #haku-memoria button{padding-inline:8px}
    #haku-memoria .hm-pie button{flex:1 1 auto}
}
`;
    function elemento(padre, tipo, clase, texto) {
        const n = doc.createElement(tipo);
        if (clase) n.className = clase;
        if (texto != null) n.textContent = String(texto);
        padre.appendChild(n);
        return n;
    }
    function boton(padre, texto, accion, clase) {
        const b = elemento(padre, 'button', clase, texto);
        b.type = 'button';
        b.addEventListener('click', accion);
        return b;
    }
    const fecha = valor => String(valor || '').replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3/$2/$1');
    const meses = ['ene','feb','mar','abr','may','jun','jul','ago','sept','oct','nov','dic'];
    function fechas(info, entrada, salida) {
        const dias = [...new Set([entrada,salida].filter(Boolean))];
        if (!dias.length) return;
        const completa = dias.map(fecha).join(' → ');
        const partes = dias.map(d=>/^(\d{4})-(\d\d)-(\d\d)$/.exec(d));
        const corta = partes.every(p=>p && meses[p[2]-1]) ? partes.map(([,anio,mes,dia],i)=>{
            const mismoMes = partes[i+1]?.[2] === mes && partes[i+1][1] === anio;
            return Number(dia) + (mismoMes ? '' : ' ' + meses[mes-1]) +
                (partes.length===2 && partes[0][1]!==partes[1][1] ? ' ' + anio : '');
        }).join(' → ') : completa;
        const rango = elemento(info,'span','hm-meta',corta);
        rango.title = completa;
        rango.setAttribute('role','time');
        rango.setAttribute('aria-label',completa);
    }

    function mostrarSincronizacion(barra, {estado, sinCoincidencia = 0} = {}) {
        if (!['cuenta','local','parcial'].includes(estado)) return;
        const mensaje = elemento(barra,'p','hm-sinc');
        mensaje.setAttribute('role','status');
        if (estado === 'cuenta') {
            const ahora = new Date();
            const hora = ahora.toLocaleTimeString('es-CL',{
                timeZone:'America/Santiago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
            });
            mensaje.textContent = 'Sincronizado con tu cuenta · ';
            elemento(mensaje,'time','',hora + ' en Chile').dateTime = ahora.toISOString();
        } else {
            mensaje.textContent = estado === 'local' ?
                'No pudimos sincronizar. Tus cambios siguen en este equipo. Volveremos a intentarlo al abrir la lista.' :
                'Sincronización parcial. Quedan casos por comprobar.';
        }
        if (sinCoincidencia > 0) elemento(mensaje,'span','',
            'No pudimos verificar algunos cambios de otra copia. Revisa que el Libro esté actualizado en ambos equipos.');
    }

    function conEstilos() {
        if (!doc.getElementById('haku-memoria-css')) elemento(doc.head,'style','',estilos).id = 'haku-memoria-css';
    }
    function crear({abrir, previsualizar, informe, consultar, verPendientes}) {
        let acceso, subtitulo, flotante, insignia, etiqueta, panel, vista, observador;
        let revision = 0, fase = 'oculto', activos = [];
        function lanzador(habilitado) {
            const anterior = doc.getElementById('haku-bubble-abrir');
            if (!habilitado) {
                anterior?.remove();
                doc.getElementById('haku-bubble-manual')?.querySelector('.hm-cerrar')?.click();
                return;
            }
            const avatar = doc.getElementById('haiku-asistente-boton');
            const avisos = root.HAIKU_ASISTENTE_LIBRO_AUTO_V1;
            if (anterior || !avatar || !avisos?.abrirResumen) return;
            conEstilos();
            const acceso = boton(avatar.parentElement,'',()=>avisos.abrirResumen(montar));
            acceso.id = 'haku-bubble-abrir';
            acceso.title = 'Abrir Haku Bubble · Consultar el Libro';
            acceso.setAttribute('aria-label','Abrir Haku Bubble');
            acceso.setAttribute('aria-haspopup','dialog');
            const svg = doc.createElementNS('http://www.w3.org/2000/svg','svg');
            svg.setAttribute('viewBox','0 0 20 20');
            svg.setAttribute('width','17');
            svg.setAttribute('height','17');
            svg.setAttribute('aria-hidden','true');
            const trazo = doc.createElementNS(svg.namespaceURI,'path');
            trazo.setAttribute('d','M10 2.5a7.5 7 0 0 0-6.3 10.8L2.5 17.5l4.7-1.6A7.5 7 0 1 0 10 2.5Z M6.5 9.5h.1m3.4 0h.1m3.4 0h.1');
            trazo.setAttribute('stroke','currentColor');
            trazo.setAttribute('stroke-width','1.7');
            trazo.setAttribute('stroke-linecap','round');
            trazo.setAttribute('stroke-linejoin','round');
            trazo.setAttribute('fill','none');
            svg.appendChild(trazo);
            acceso.appendChild(svg);
            avatar.after(acceso);
            function montar(aviso,ocultar) {
                const cerrar = ()=>{
                    ocultar();
                    acceso.focus({preventScroll:true});
                };
                const barra = elemento(aviso,'div','haku-libro-auto__marca','Haku Bubble · Libro de reservas');
                const salir = boton(barra,'×',cerrar,'hm-cerrar');
                salir.setAttribute('aria-label','Cerrar');
                salir.title = 'Cerrar';
                const cuerpo = elemento(aviso,'div','haku-libro-auto__cuerpo');
                cuerpo.setAttribute('role','status');
                cuerpo.setAttribute('aria-atomic','true');
                const pie = elemento(aviso,'div','haku-libro-auto__acciones');
                boton(pie,'Ver pendientes',()=>{cerrar();verPendientes();},'haku-libro-auto__incorporar');
                boton(pie,'Volver a comprobar',()=>leer(true),'hm-comprobar');
                function leer(forzar) {
                    resumen({estado:'revisando'});
                    void consultar(forzar,()=>aviso.isConnected);
                }
                leer(false);
                salir.focus({preventScroll:true});
            }
        }
        function resumen({estado,datos,copiaObsoleta}) {
            const aviso = doc.getElementById('haku-bubble-manual');
            if (!aviso) return;
            const cuerpo = aviso.querySelector('.haku-libro-auto__cuerpo');
            const ver = aviso.querySelector('.haku-libro-auto__incorporar');
            const comprobar = aviso.querySelector('.hm-comprobar');
            cuerpo.replaceChildren();
            ver.hidden = true;
            comprobar.disabled = estado === 'revisando';
            const titulo = texto=>elemento(cuerpo,'strong','haku-libro-auto__titulo',texto);
            if (root.navigator.onLine === false) {
                comprobar.disabled = false;
                titulo('Sin conexión. Vuelve a comprobar cuando tengas internet.');
            } else if (estado === 'revisando') titulo('Comprobando pendientes…');
            else if (estado === 'sinLibro') titulo('No hay un Libro cargado en este equipo. Abre el Libro de reservas para consultarlo.');
            else if (estado !== 'listo') titulo(copiaObsoleta ?
                'La copia del Libro cambió. Recarga la página para ver los pendientes.' : 'No pudimos comprobar los pendientes del Libro.');
            else {
                const {listos,revisar,incompleto,sincronizacion:sync} = datos;
                const total = listos.length + revisar.length;
                const parcial = incompleto || (sync && (sync.estado !== 'cuenta' || sync.sinCoincidencia > 0));
                if (total) {
                    const grupos = [];
                    if (revisar.length) grupos.push(revisar.length + ' por revisar');
                    if (listos.length) grupos.push(listos.length + (listos.length===1?' listo':' listos') + ' para incorporar');
                    titulo(grupos.join(' · '));
                    ver.textContent = 'Ver pendientes (' + total + ')';
                    ver.hidden = false;
                    for (const fila of revisar.slice(0,2)) {
                        const linea = elemento(cuerpo,'div','hm-linea');
                        const cabana = fila.cabana ? 'Cab. ' + fila.cabana : '';
                        elemento(linea,'strong','',[cabana,fecha(fila.entrada)].filter(Boolean).join(' · '));
                        if (fila.detalle) linea.append(' · ' + fila.detalle);
                    }
                } else if (!parcial) titulo('Sin pendientes en la copia revisada.');
                if (parcial) elemento(cuerpo,'p','hm-parcial',sync?.estado === 'local' ?
                    'Solo se revisó este equipo. Falta sincronizar con tu cuenta.' :
                    'Revisión parcial. Quedan cambios por comprobar.');
                else if (total) elemento(cuerpo,'p','haku-libro-auto__aviso','Según la copia del Libro en este equipo.');
            }
        }
        function cerrar() {
            revision++;
            if (!vista) return;
            const restaurar = vista.contains(doc.activeElement);
            observador?.disconnect();
            observador = null;
            vista.remove();
            vista = null;
            for (const elemento of activos) elemento.inert = false;
            activos = [];
            acceso.setAttribute('aria-expanded','false');
            acceso.disabled = false;
            if (restaurar && !panel.hidden) acceso.focus({preventScroll:true});
        }
        function iniciar() {
            if (acceso?.isConnected) return true;
            panel = doc.getElementById('haiku-asistente-panel');
            flotante = doc.getElementById('haiku-asistente-boton');
            subtitulo = panel?.querySelector('.haiku-asistente-titulo > span');
            if (!subtitulo || !flotante) return false;
            etiqueta = flotante.getAttribute('aria-label');
            conEstilos();
            acceso = boton(subtitulo.parentElement,'',solicitar,'haku-memoria-acceso');
            subtitulo.replaceWith(acceso);
            acceso.setAttribute('aria-expanded','false');
            return true;
        }
        function rotulo(total) {
            insignia?.remove();
            insignia = null;
            if (etiqueta == null) flotante.removeAttribute('aria-label');
            else flotante.setAttribute('aria-label',etiqueta);
            if (total > 0) {
                insignia = elemento(flotante,'span','haku-memoria-insignia',total > 99 ? '99+' : total);
                insignia.setAttribute('aria-hidden','true');
                flotante.setAttribute('aria-label',(etiqueta || 'Abrir Haku') + ' · Pendientes del Libro · ' + total);
            }
        }
        async function solicitar() {
            if (fase==='oculto') return;
            // Una revisión en segundo plano ya tiene una consulta en curso.
            if (fase==='revisando') {
                if (!vista) estado({estado:'revisando',abrir:true});
                return;
            }
            if (vista && fase==='listo') { cerrar(); return; }
            const id = revision;
            try { await abrir(); }
            catch (_) { if(id === revision && fase !== 'oculto') estado({estado:'error'}); }
        }
        function marco(sincronizacion) {
            revision++;
            if (!vista) {
                vista = elemento(panel,'section');
                vista.id = 'haku-memoria';
                vista.setAttribute('aria-label','Pendientes del Libro');
                acceso.setAttribute('aria-expanded','true');
                const cabecera = panel.querySelector('.haiku-asistente-cabecera');
                const ajustar = () => {
                    if (vista) vista.style.top = (cabecera.offsetTop + cabecera.offsetHeight) + 'px';
                };
                ajustar();
                if (root.ResizeObserver) {
                    observador = new root.ResizeObserver(ajustar);
                    observador.observe(cabecera);
                }
                activos = Array.from(panel.children).filter(n=>n!==cabecera && n!==vista && !n.inert);
                for (const elemento of activos) elemento.inert = true;
            }
            vista.replaceChildren();
            const barra = elemento(vista,'div','hm-barra');
            if (sincronizacion) mostrarSincronizacion(barra,sincronizacion);
            const volver = boton(barra,'← Volver',cerrar);
            const lista = elemento(vista,'div','hm-lista');
            return {lista,volver};
        }
        function estado({estado: valor,total = 0,incompleto = false,copiaObsoleta = false,abrir = false}) {
            fase = valor;
            if (valor !== 'listo') resumen({estado:valor,copiaObsoleta});
            if (fase === 'oculto') {
                cerrar();
                if (!acceso) return;
                rotulo(0);
                acceso.replaceWith(subtitulo);
                acceso = null;
                return;
            }
            if (!iniciar()) return;
            const listo = fase === 'listo';
            const abrirAhora = abrir && !panel.hidden;
            acceso.disabled = fase === 'revisando' && Boolean(vista || abrirAhora);
            acceso.textContent = listo ? 'Pendientes del Libro · ' + (incompleto ? (total ? total + '+' : 'Parcial') : total) :
                copiaObsoleta ? 'Recarga para ver pendientes' : fase === 'error' ? 'Reintentar pendientes' : 'Revisando el Libro…';
            rotulo(listo ? total : 0);
            if ((vista || abrirAhora) && !listo) {
                const error = fase === 'error';
                if (!error && vista?.getAttribute('aria-busy') === 'true') return;
                const {lista,volver} = marco();
                vista.setAttribute('aria-busy',String(!error));
                elemento(lista,'p',error ? 'hm-aviso' : 'hm-vacio',
                    error ? 'No se pudo comprobar qué queda pendiente. Inténtalo de nuevo.' : 'Comprobando pendientes…').setAttribute('role','status');
                if (error) boton(lista,'Reintentar',solicitar);
                if (abrirAhora) volver.focus({preventScroll:true});
            }
        }
        function mostrar({listos = [], revisar = [], incompleto = false, sincronizacion}) {
            if (fase!=='listo' || !acceso?.isConnected || panel.hidden) return;
            const {lista,volver} = marco(sincronizacion);
            vista.setAttribute('aria-busy','false');
            const id = revision;
            const seleccion = [];
            let todos;
            if (incompleto && sincronizacion?.estado !== 'parcial') elemento(lista,'p','hm-aviso',
                'No se pudieron comprobar todos los cambios. El informe conserva los casos por revisar.');
            const completa = !sincronizacion || (sincronizacion.estado === 'cuenta' && !(sincronizacion.sinCoincidencia > 0));
            if (!listos.length && !revisar.length && !incompleto && completa)
                elemento(lista,'p','hm-vacio','No quedan cambios operativos pendientes en esta vista. El informe conserva los demás cambios.');
            function casilla(padre) {
                const entrada = elemento(padre,'input');
                entrada.type = 'checkbox';
                return entrada;
            }
            function seccion(titulo, filas, elegir) {
                if (!filas.length) return;
                const grupo = elemento(lista,'details',elegir?'hm-listos':'hm-revisar');
                grupo.open = !elegir || !revisar.length;
                elemento(grupo,'summary','',titulo + ' (' + filas.length + ')');
                if (elegir) {
                    const linea = elemento(grupo,'label','hm-fila hm-lote');
                    todos = casilla(linea);
                    elemento(linea,'strong','','Seleccionar todos los listos');
                    todos.addEventListener('change',()=>{
                        for (const {campo} of seleccion) campo.checked = todos.checked;
                        actualizar();
                    });
                }
                for (const f of filas) {
                    const fila = elemento(grupo,elegir?'label':'div','hm-fila');
                    if (elegir) {
                        const campo = casilla(fila);
                        campo.addEventListener('change',actualizar);
                        seleccion.push({campo,clave:f.clave});
                    }
                    const info = elemento(fila,'span','hm-datos');
                    const reserva = elemento(info,'span','hm-reserva');
                    elemento(reserva,'strong','',f.titular || 'Titular por revisar');
                    const cabana = f.cabana == null ? '' :
                        (String(f.cabana).includes(',') ? 'Cabañas ' : 'Cabaña ') + f.cabana;
                    if (cabana) elemento(reserva,'span','hm-meta',cabana);
                    const detalle = elemento(info,'span');
                    fechas(detalle,f.entrada,f.salida);
                    if (f.detalle) detalle.append((detalle.firstChild?' · ':'') + f.detalle);
                }
            }
            seccion('Requieren revisión',revisar,false);
            seccion('Listos para incorporar',listos,true);
            const pie = elemento(vista,'div','hm-pie');
            const verInforme = boton(pie,'Ver informe',()=>ejecutar(informe));
            const elegidos = () => seleccion.filter(x=>x.campo.checked).map(x=>x.clave);
            const ver = listos.length ? boton(pie,'',()=>ejecutar(()=>previsualizar(elegidos())),'hm-principal') : null;
            let ocupado = false;
            function actualizar() {
                if (!ver) return;
                const n = elegidos().length;
                ver.textContent = 'Ver selección (' + n + ')';
                ver.disabled = ocupado || !n;
                if (todos) {
                    todos.checked = n === seleccion.length;
                    todos.indeterminate = !todos.checked && n > 0;
                }
            }
            async function ejecutar(fn) {
                if (id !== revision || ocupado) return;
                ocupado = true;
                verInforme.disabled = true;
                for (const campo of lista.querySelectorAll('input')) campo.disabled = true;
                actualizar();
                try {
                    if (await fn() && id === revision) cerrar();
                    else if (id === revision && fase === 'listo') {
                        let mensaje = lista.querySelector('[role="alert"]');
                        if (!mensaje) mensaje = elemento(lista,'p','hm-aviso');
                        mensaje.setAttribute('role','alert');
                        mensaje.textContent = 'Termina primero la revisión abierta en Haku y vuelve a intentarlo.';
                        mensaje.scrollIntoView({block:'nearest'});
                    }
                } catch (_) {
                    if (id === revision) estado({estado:'error'});
                } finally {
                    if (id === revision) {
                        ocupado = false;
                        verInforme.disabled = false;
                        for (const campo of lista.querySelectorAll('input')) campo.disabled = false;
                        actualizar();
                    }
                }
            }
            actualizar();
            volver.focus({preventScroll:true});
        }
        root.addEventListener('haiku:panel-estado', e=>{ if (e.detail?.abierto === false) cerrar(); });
        return {estado,mostrar,cerrar,lanzador,resumen};
    }
    root.HAIKU_LIBRO_MEMORIA_VISTA_V1 = Object.freeze({crear});
})(window);
