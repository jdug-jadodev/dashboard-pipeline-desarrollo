// Criterios de aceptación con evidencia: cada criterio (del work item o del requerimiento) se cruza
// con las pruebas que el agente de Pruebas dice que lo verifican y con el resultado real de JUnit.

const RE_CRITERIO = /^\s*(?:[-*>#]+\s*)?(?:\*\*|__)?\s*(?:CA|AC|criterio(?:\s+de\s+aceptaci[oó]n)?)\s*[-_ ]?\s*0*(\d{1,3})\b\s*(?:\*\*|__)?\s*[—–:\-.)]*\s*(?:\*\*|__)?\s*(.*)$/i;

export const idCriterio = (n) => `CA-${String(n).padStart(2, '0')}`;

// "CA-1", "ca 01", "AC-01" → "CA-01"; lo que no tenga número se deja como viene.
export function normalizarId(id) {
  const m = String(id ?? '').match(/(\d{1,3})/);
  return m ? idCriterio(Number(m[1])) : String(id ?? '').trim();
}

export function parsearCriterios(texto) {
  const lista = [];
  let actual = null;
  for (const linea of String(texto ?? '').split(/\r?\n/)) {
    const m = linea.match(RE_CRITERIO);
    if (m) {
      actual = { id: idCriterio(Number(m[1])), titulo: m[2].replace(/\*\*|__/g, '').trim(), texto: '' };
      if (lista.some((c) => c.id === actual.id)) actual.id = `${actual.id}-${lista.length + 1}`;
      lista.push(actual);
    } else if (actual && linea.trim()) {
      actual.texto += `${actual.texto ? '\n' : ''}${linea.trim()}`;
    }
  }
  return lista.map((c) => ({ ...c, titulo: c.titulo || c.texto.split('\n')[0].slice(0, 160) }));
}

export function criteriosDe(estado) {
  return parsearCriterios(estado?.item?.criterios ?? '');
}

// "pkg.ClaseTest#metodo()", "ClaseTest.metodo", "ClaseTest::metodo", "ClaseTest" (todas las de la clase) o "metodo".
function partes(ref) {
  const s = String(ref ?? '').replace(/[`'"]/g, '').trim().replace(/\(.*\)\s*$/, '');
  const sep = s.split(/\s*(?:#|::|>)\s*/);
  if (sep.length >= 2) return { clase: simple(sep[0]), metodo: sep.at(-1) };
  const i = s.lastIndexOf('.');
  if (i > 0) {
    const previo = s.slice(s.lastIndexOf('.', i - 1) + 1, i);
    if (/^[A-Z]/.test(previo)) return { clase: previo, metodo: s.slice(i + 1) };
    return { clase: simple(s), metodo: '' };
  }
  return /^[A-Z]/.test(s) ? { clase: s, metodo: '' } : { clase: '', metodo: s };
}

const simple = (clase) => String(clase ?? '').split('.').pop();
const metodoDe = (nombre) => String(nombre ?? '').replace(/[([].*$/, '').trim();

function buscarCasos(ref, casos) {
  const { clase, metodo } = partes(ref);
  const deClase = (c) => !clase || simple(c.clase) === clase || simple(c.clase).startsWith(`${clase}$`);
  if (!metodo) return casos.filter((c) => clase && deClase(c));
  return casos.filter((c) => deClase(c) && (metodoDe(c.nombre) === metodo || c.nombre === metodo));
}

function estadoRef(encontrados) {
  if (!encontrados.length) return 'no-encontrada';
  if (encontrados.some((c) => c.estado === 'fallo')) return 'fallo';
  if (encontrados.every((c) => c.estado === 'omitida')) return 'omitida';
  return 'ok';
}

const listaPruebas = (x) => (Array.isArray(x?.pruebas) ? x.pruebas : typeof x?.pruebas === 'string' ? [x.pruebas] : []).map((p) => (typeof p === 'string' ? p : p?.ref ?? p?.prueba ?? p?.nombre ?? '')).filter(Boolean);

// criterios: los del work item; mapeo: lo que entregó el agente de Pruebas; casos: [{clase, nombre, estado}] de JUnit.
export function cruzarCriterios(criterios, mapeo, casos) {
  const porId = new Map((Array.isArray(mapeo) ? mapeo : []).filter((x) => x?.id).map((x) => [normalizarId(x.id), x]));
  const base = criterios?.length ? criterios : [...porId.entries()].map(([id, x]) => ({ id, titulo: x.titulo ?? '', texto: '' }));
  return base.map((c) => {
    const m = porId.get(c.id) ?? {};
    const pruebas = listaPruebas(m).map((ref) => {
      const hallados = buscarCasos(ref, casos ?? []);
      return { ref, estado: estadoRef(hallados), casos: hallados.length };
    });
    let estado;
    if (pruebas.length) {
      if (pruebas.some((p) => p.estado === 'fallo')) estado = 'falla';
      else if (pruebas.every((p) => p.estado === 'ok')) estado = 'verificado';
      else estado = 'sin-evidencia';
    } else estado = m.manual ? 'manual' : 'sin-prueba';
    return { id: c.id, titulo: c.titulo || m.titulo || '', como: m.como ?? m.evidencia ?? '', manual: Boolean(m.manual), pruebas, estado };
  });
}

export function resumenCriterios(lista) {
  const n = (e) => lista.filter((c) => c.estado === e).length;
  return { total: lista.length, verificados: n('verificado'), fallan: n('falla'), sinPrueba: n('sin-prueba') + n('sin-evidencia'), manuales: n('manual') };
}

export const TEXTO_ESTADO = {
  verificado: 'verificado con pruebas que pasan',
  falla: 'alguna de sus pruebas falla',
  'sin-evidencia': 'la prueba indicada no aparece en el reporte JUnit',
  'sin-prueba': 'sin prueba automatizada',
  manual: 'se valida manualmente',
};
