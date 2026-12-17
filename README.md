# Grant Benson: Computer Science Portfolio

An interactive portfolio that lays out Grant Benson's projects as a force-directed graph across
three areas: AI/ML, Games/Simulations and Cybersecurity. Choose an area to zoom in, open a project
for its write-up, media and links, or switch to the List view. The Contact page has the bio and the
resume.

**Live site:** <https://gjgamejam.github.io/Portfolio/>

## How it is built

- **No framework and no build step:** plain HTML, CSS and ES modules, served as they are.
- **The graph** is a force-directed layout that is solved rather than simulated on screen
  (`js/graph/desktop-layout.js`): once per window size the forces run to rest and give every
  project a home around its area's hub, each spoke at its own length, with repulsion measured
  between the real label shapes. `js/graph/simulation.js` then only eases each project toward its
  home plus a slow drift of its own, sized to the free space around it. `js/graph/camera.js`
  frames an area beside the project drawer and eases the zoom. A fixed 16ms loop steps all of it
  and repaints only what moves.
- **On phones** the page opens on the List view. The graph has its own layout there
  (`js/graph/compact-layout.js`: a cell per area, then a Lloyd relaxation that spreads the
  projects through it), and pinching out returns to the overview.
- **Styling** comes from design tokens (`css/tokens.css`, `css/theme.css`) and BEM class names. A
  `data-tone` attribute gives each area its colour.
- **The project data** in `js/data/` is generated from structured content records by a tool kept
  outside this repository, which is why its header comments name files that are not here.

## Run it locally

```bash
npx http-server -p 8765 -c-1    # from the repository root
```

Then open <http://127.0.0.1:8765/> (any free port works). It has to be served over HTTP: browsers block ES modules on
pages opened straight from disk (`file://`), so only the header would render.

## Layout

```
index.html                  the page shell
favicon.png                 the tab icon, carried over from the old site
css/                        tokens and theme, then components, layout and one file per view
js/
  main.js, app.js           entry point and controller (state, the 16ms loop, rendering)
  config.js                 every tuning number: breakpoints, zoom, drawer size, motion
  data/                     generated project and site data
  model/                    areas and projects: lookups and ordering
  graph/                    the two layouts, the motion and the camera
  views/                    one module per piece of UI
  lib/                      an escaping HTML template, the pinch-out gesture and a stable hash
assets/flocking/            the live flocking demo shown in its project panel
media/                      the images, videos and list thumbnails the site shows
Grant-Benson-Resume.pdf     the resume linked from the Contact page
```

## License

The code is released under the MIT License (see `LICENSE`). The images, videos, resume and written
content are not covered by that license: they remain © Grant Benson, all rights reserved.
