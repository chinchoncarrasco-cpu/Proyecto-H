const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'supabase-vinculos-estables-v1.js'), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('Calendario consulta hasta 100 IDs y conserva los vínculos entre lotes', async () => {
    const reservas = Array.from({ length: 205 }, (_, i) => ({
        id: uuid(i), grupo_reserva_id: uuid(1000 + i), estado_reserva: 'confirmada'
    }));
    // Las reservas 100 y 101 quedan a ambos lados del primer corte.
    reservas[100].grupo_reserva_id = reservas[99].grupo_reserva_id;
    const estadias = reservas.map(r => ({ reserva_id: r.id, estado_estadia: 'confirmada' }));
    estadias.push({ reserva_id: reservas[202].id, estado_estadia: 'hospedada' });
    estadias.push({ reserva_id: reservas[203].id, estado_estadia: 'no_show' });
    const ids = reservas.map(r => r.id);
    const grupos = [...new Set(reservas.map(r => r.grupo_reserva_id))];
    // Un integrante no visible también cuenta. Una cancelación, en cambio, no cuenta.
    reservas.push({ id: uuid(205), grupo_reserva_id: reservas[204].grupo_reserva_id, estado_reserva: 'confirmada' });
    reservas.push({ id: uuid(206), grupo_reserva_id: reservas[203].grupo_reserva_id, estado_reserva: 'cancelada' });

    const tablas = { reservas, reserva_estadias: estadias };
    const lotes = { id: [], reserva_id: [], grupo_reserva_id: [] };
    const barras = [...ids, ids[100] + '::TRAMO::2', 'BLQ-MANUAL'].map(reservaId => ({
        dataset: { reservaId }, textContent: 'Reserva', isConnected: true,
        classList: { contains: () => false },
        prepend(marca) { this.marca = marca.textContent; }
    }));
    const contexto = {
        haikuSesion: {}, addEventListener() {},
        haikuSupabase: {
            from(tabla) {
                return { select() {
                    return { async in(columna, valores) {
                        lotes[columna].push([...valores]);
                        return { data: tablas[tabla].filter(fila => valores.includes(fila[columna])) };
                    } };
                } };
            }
        },
        document: {
            addEventListener() {},
            querySelectorAll: selector => selector.includes('.calendario-reserva-barra') ? barras : [],
            createElement: () => ({ dataset: {}, setAttribute() {} })
        },
        console: { info() {}, warn: (...args) => assert.fail(String(args)) }
    };
    contexto.window = contexto;
    vm.runInNewContext(codigo, contexto);
    await contexto.HAIKU_VINCULOS_ESTABLES_V1.refrescarCalendario();

    for (const [columna, consultas] of Object.entries(lotes)) {
        const esperados = columna === 'grupo_reserva_id' ? grupos : ids;
        assert.deepEqual(consultas.map(lote => lote.length), [100, 100, esperados.length - 200]);
        assert.deepEqual(consultas.flat(), esperados);
    }
    assert.deepEqual(barras.filter(b => b.marca === '↳').map(b => b.dataset.reservaId),
        [ids[99], ids[100], ids[202], ids[204], ids[100] + '::TRAMO::2']);
});
