// Arrastre con ratón. El gesto táctil y las barras de desplazamiento siguen a cargo del navegador.
(() => {
    'use strict';
    const visor = document.querySelector('#calendario-linea .hcl-scroll');
    if (!visor) return;
    const umbral = 5;

    function descartarClicDelArrastre() {
        // Interceptar antes de los manejadores de bloqueo instalados en document.
        // Una nueva pulsación inicia otro gesto y conserva su clic.
        const espera = new AbortController();
        const opciones = { capture: true, signal: espera.signal };
        window.addEventListener('click', e => {
            if (!e.detail || !visor.contains(e.target)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            espera.abort();
        }, opciones);
        window.addEventListener('pointerdown', () => espera.abort(), opciones);
        setTimeout(() => espera.abort(), 350);
    }

    visor.addEventListener('pointerdown', inicio => {
        if (inicio.pointerType !== 'mouse' || inicio.button !== 0 || !inicio.isPrimary ||
            inicio.altKey || inicio.ctrlKey || inicio.metaKey || inicio.shiftKey ||
            !inicio.target.closest('.hcl-tabla') ||
            inicio.target.closest('a, input, textarea, select, [contenteditable], [role="dialog"]')) return;

        const id = inicio.pointerId;
        const gesto = new AbortController();
        const opciones = { capture: true, signal: gesto.signal };
        let x = inicio.clientX, y = inicio.clientY;
        let arrastrando = false;

        function terminar(e) {
            if (e.pointerId !== undefined && e.pointerId !== id) return;
            gesto.abort();
            if (!arrastrando) return;
            visor.classList.remove('hcl-arrastrando');
            if (visor.hasPointerCapture(id)) visor.releasePointerCapture(id);
            if (e.type !== 'pointerdown') descartarClicDelArrastre();
        }

        function mover(e) {
            if (e.pointerId !== id) return;
            if (!(e.buttons & 1)) return terminar(e);
            const dx = x - e.clientX, dy = y - e.clientY;
            if (!arrastrando) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) < umbral) return;
                // Capturar sólo después del umbral conserva el destino de los clics normales.
                visor.setPointerCapture(id);
                visor.classList.add('hcl-arrastrando');
                arrastrando = true;
            }
            e.preventDefault();
            // Usar el desplazamiento actual. Al extender las fechas se reemplaza la
            // tabla y se restablece scrollLeft incluso con el botón aún pulsado.
            visor.scrollBy({ left: dx, top: dy, behavior: 'instant' });
            x = e.clientX;
            y = e.clientY;
        }

        visor.addEventListener('selectstart', e => e.preventDefault(), opciones);
        visor.addEventListener('dragstart', e => e.preventDefault(), opciones);
        visor.addEventListener('lostpointercapture', terminar, opciones);
        // Si se soltó fuera de la ventana antes de superar el umbral, descartar el gesto antiguo.
        window.addEventListener('pointerdown', terminar, opciones);
        window.addEventListener('pointermove', mover, opciones);
        window.addEventListener('pointerup', terminar, opciones);
        window.addEventListener('pointercancel', terminar, opciones);
        window.addEventListener('blur', terminar, { signal: gesto.signal });
    }, true);
})();
