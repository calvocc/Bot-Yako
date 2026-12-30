# Entrega 4: la academia recibe el equipo de las familias

Hoja de ruta para retomar el trabajo. Rama: `claude/dazzling-faraday-tsqa7q` en los dos repositorios. Las reglas están en `docs/yako-familias.md`, punto 8.

## Cómo funciona

1. El dueño del equipo saca su enlace (`/a/<token>`). No es el código del equipo: con ese se entra como familia.
2. La dirección abre el enlace, ve nombre y cantidades (**ningún nombre de niño**) y pide el equipo.
3. Cada familia responde por su hijo. Vale la última respuesta de cualquiera de sus acudientes.
4. La dirección ve solo a los niños con permiso, dice si alguno ya está en la academia y trae el equipo.
5. Se crea un equipo nuevo en la academia con esos niños y los partidos cerrados. Lo de los demás queda como «Gol del equipo». Los niños nuevos se cobran desde ese día.
6. Si después otra familia da permiso, la dirección lo trae otra vez: nada se repite, porque cada copia tiene un id que sale del original.

Lo de la familia no se toca nunca. Lo que la academia ya recibió es suyo: quitar el permiso después solo frena lo que falte por traer.

## Piezas

| Pieza | Archivo |
| --- | --- |
| Tablas (`0078`, solo agrega) | `src/db/schema/traspasos.ts` |
| Reglas puras | `src/familias/traspaso.ts` |
| Servicio y rutas | `src/familias/traspaso.service.ts`, `src/familias/traspaso.controller.ts` |
| Plan pagado en las dos fichas | `src/familias/plan-vigente.ts` |

## Avance

- [x] Tablas y migración
- [x] Reglas puras con pruebas
- [x] Enlace, pedir, permisos y cancelar
- [x] Traer el equipo: niños, acudientes y partidos
- [x] El plan pagado vale en las dos fichas
- [x] Los partidos traídos no dan puntos, ranking ni pagos al personal
- [x] Contrato (`openapi.ts`)
- [ ] Prueba completa (`test/traspaso-familia.e2e-spec.ts`): **el servicio compila, pero todavía no se ha corrido contra una base**. Falta también correr todas las pruebas del repositorio
- [ ] Panel: FaInvitar, FaPermiso y FaRecibir (diseño ya aprobado; cambiar los textos de precio, que son de antes)

## Antes de fusionar

Tiene migración: sacar el `pg_dump` y la huella antes y después.
