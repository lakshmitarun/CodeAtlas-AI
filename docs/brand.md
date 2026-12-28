# CodeAtlas AI identity

The connected A represents source files forming an architecture. The mark uses
navy `#102a36`, mint `#64deca` and pale mint `#e6fff8`. Use the shared `Brand`
component for the website wordmark and keep the AI badge attached to the name.
The logo has a decorative image with accessible adjacent text; linked instances
name their destination.

Assets in `public/brand/` include the scalable mark, light/dark wordmarks,
192/512 px PNG icons and a social card SVG. “Light” is for light backgrounds;
“dark” is for dark backgrounds. Preserve the mark's proportions and leave space
around it. The primary mark remains legible down to a 16 px favicon.

App metadata assets include an SVG icon, 16/32/48 px ICO, 180 px Apple icon and
1200×630 PNG Open Graph/Twitter previews. Next.js discovers these using its file
conventions. Update the canonical SVG and run `node scripts/generate-brand.mjs`
to regenerate exports with the installed Sharp renderer. No external image API,
font download or credentials are needed.
