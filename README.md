# Steam Game Randomizer

¿Cientos de juegos en Steam y no sabes cuál abrir? Elige qué te apetece, gira la ruleta y juega a lo que toque.

![La ruleta con un juego elegido](docs/captura.png)

## Qué hace

- Lee tu biblioteca de Steam y la pone en una ruleta con las portadas de tus juegos.
- Trae seis modos: lo que sea, sin jugar, empezados, multijugador para un rato, olvidados y joyas sin estrenar.
- Cada modo se puede cambiar, y puedes guardar los tuyos. Filtra por horas, tiempo sin abrirlo, un jugador, multijugador o cooperativo, géneros, reseñas, instalados, mando y Steam Deck.
- Puede dar la misma probabilidad a todos los juegos, o favorecer a los menos jugados o a los mejor valorados.
- No repite los últimos que tocaron, y puedes sacar juegos del sorteo para siempre.
- Incluye los juegos que te presta tu familia de Steam. Añade a cada familiar en Ajustes.
- Abre o instala en Steam el juego que tocó, y te lleva a su página de HowLongToBeat para ver cuánto dura.
- Se actualiza sola: descarga la versión nueva y la instala con un clic.
- Está en español y en inglés.

## Empezar

1. Descarga el instalador desde la sección Releases de este repositorio.
2. Saca tu clave gratuita en <https://steamcommunity.com/dev/apikey>. Si pide un dominio, escribe `localhost`.
3. Pega la clave, elige tu cuenta y conecta.

Si Steam no muestra tus juegos, pon «Detalles de los juegos» en Público en la privacidad de tu perfil.

**Tu clave** se guarda en el almacén de contraseñas del sistema (en Windows, el Administrador de credenciales) y solo se envía a Steam. Al abrir, la app pregunta a GitHub si hay una versión nueva y la descarga, sin mandar datos tuyos. Al pulsar «Cuánto dura», pregunta a Wikidata por el número de ese juego. No hay servidores propios ni telemetría.

## Desarrollo

Hace falta [Node](https://nodejs.org) 24, [Rust](https://rustup.rs) y los [requisitos de Tauri](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run dev     # abre la app
npm test        # pruebas
npm run build   # crea el instalador
```

- `src/logic.js`: modos, filtros y sorteo.
- `src/i18n.js`: textos. Para añadir un idioma, copia un bloque y añádelo al selector de `index.html`.
- `src-tauri/src/steam.rs`: conexión con Steam.

Para publicar una versión: `npm version patch` y `git push --follow-tags`. GitHub crea los instaladores en un borrador de release; la app se actualiza en los equipos de los usuarios cuando lo publicas. Los instaladores se firman con el secreto `TAURI_SIGNING_PRIVATE_KEY`; sin esa misma clave, las apps instaladas rechazan la actualización.

Licencia MIT. La tipografía Figtree usa la licencia OFL (`src/fonts/LICENSE`). Proyecto no oficial, sin relación con Valve; Steam es una marca de Valve Corporation.
