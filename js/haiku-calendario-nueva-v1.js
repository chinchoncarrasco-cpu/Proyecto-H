// La selección del calendario abre el paso de ocupación de Nueva reserva.
// El botón Crear reserva del modal conserva su propia validación al guardar.
(() => {
    'use strict';

    let solicitud = 0;
    const porId = id => document.getElementById(id);

    function comprobarAcceso() {
        if (!window.haikuTienePermiso?.('reservas.crear')) {
            throw new Error('Tu usuario no tiene permiso para crear reservas.');
        }
        const modal = porId('modal-nueva-reserva');
        const boton = porId('boton-nueva-reserva');
        if (!modal || !boton || boton.disabled || !window.haikuSupabase?.rpc ||
            typeof mostrarPasoCabanasReserva !== 'function') {
            throw new Error('Nueva reserva todavía no está disponible. Vuelve a intentarlo.');
        }
        if (!modal.hidden) throw new Error('Ya hay un formulario de reserva abierto.');
    }

    async function abrir({ cabana, desde, hasta, contacto, signal }) {
        const id = ++solicitud;
        signal?.throwIfAborted();
        comprobarAcceso();
        const numero = String(cabana);
        if (!fechaContextoValida(desde) || !fechaContextoValida(hasta) || desde >= hasta ||
            !Object.hasOwn(catalogoCabanasReserva, numero)) {
            throw new Error('Selecciona una cabaña y una fecha de salida posterior al ingreso.');
        }
        const usuario = window.haikuSesion?.auth?.id;
        const { data, error } = await window.haikuSupabase.rpc('haiku_cabanas_disponibles', {
            p_fecha_ingreso: desde, p_fecha_salida: hasta, p_tipo_estadia: 'alojamiento'
        });
        signal?.throwIfAborted();
        if (id !== solicitud || window.haikuSesion?.auth?.id !== usuario) {
            throw new DOMException('Se canceló la selección anterior.', 'AbortError');
        }
        comprobarAcceso();
        if (error || !Array.isArray(data)) {
            throw new Error('No se pudo comprobar la disponibilidad. Intenta de nuevo.');
        }
        const disponibles = new Set(data.map(item => String(item.numero)));
        const ocupada = 'La cabaña ' + numero + ' ya no está disponible en esas fechas.';
        if (!disponibles.has(numero) || !cabanaDisponibleParaBloqueo(numero, desde, hasta)) {
            throw new Error(ocupada);
        }

        // El clic nativo reinicia edición, tramos, Full Day y selección múltiple.
        porId('boton-nueva-reserva').click();
        const modal = porId('modal-nueva-reserva');
        if (modal.hidden || modoFormularioReserva !== 'crear') {
            throw new Error('No se pudo abrir Nueva reserva.');
        }
        try {
            // El selector Full Day normalmente repinta sus clases de forma diferida.
            modal.querySelectorAll('[data-haiku-tipo-estadia]').forEach(el => {
                el.classList.toggle('activo', el.dataset.haikuTipoEstadia === 'alojamiento');
            });
            mesReservaBase = new Date(desde.slice(0, 7) + '-01T12:00:00');
            fechaLlegadaReserva = desde;
            fechaSalidaReserva = hasta;
            renderizarCalendarioNuevaReserva();
            actualizarSeleccionCalendarioReserva();

            // La consulta ya terminó. No iniciar las consultas diferidas de Continuar
            // que volverían a deshabilitar el botón después de seleccionar la cabaña.
            mostrarPasoCabanasReserva();
            const lista = porId('lista-cabanas-disponibles');
            for (const tarjeta of lista.querySelectorAll('.reserva-cabana-opcion[data-cabana]')) {
                if (!disponibles.has(tarjeta.dataset.cabana)) tarjeta.remove();
            }
            const elegida = lista.querySelector('.reserva-cabana-opcion[data-cabana="' + numero + '"]');
            if (!elegida) throw new Error(ocupada);
            lista.prepend(elegida);
            window.HAIKU_RESERVA_MULTIPLE_V1?.prepararPasoCabana?.();
            elegida.click();
            if (String(cabanaSeleccionadaReserva) !== numero || porId('continuar-reserva-detalles').disabled) {
                throw new Error('No se pudo seleccionar la cabaña. Vuelve a intentarlo.');
            }
            const resumen = document.createElement('small');
            resumen.id = 'haiku-disponibilidad-supabase-v2';
            resumen.textContent = 'Ingreso ' + formatearFechaReserva(desde) + ' · Salida ' + formatearFechaReserva(hasta);
            lista.before(resumen);
            if (contacto) {
                porId('reserva-nuevo-titular').value = [contacto.nombre, contacto.apellido].filter(Boolean).join(' ').trim();
                porId('reserva-nuevo-correo').value = contacto.correo || '';
                porId('reserva-nuevo-telefono').value = contacto.telefono || '';
            }
            modal.scrollTop = 0;
            elegida.focus({ preventScroll: true });
            return true;
        } catch (e) {
            porId('cerrar-nueva-reserva').click();
            throw e;
        }
    }

    window.HAIKU_CALENDARIO_NUEVA_V1 = Object.freeze({ abrir });
})();
