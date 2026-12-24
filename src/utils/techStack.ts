export interface TechLayer {
  name: string;
  items: {
    title: string;
    role: string;
  }[];
}

export const TECH_STACK_LAYERS: readonly TechLayer[] = [
  {
    name: 'Frontend & Typography',
    items: [
      {
        title: 'React 19 + TypeScript',
        role: 'Modular UI components, strict types, and ref-driven WebGL loop completely decoupled from React renders.',
      },
      {
        title: 'Vite 8',
        role: 'Fast ES module development server, asset bundling, and production builds.',
      },
      {
        title: 'Tailwind CSS v4',
        role: 'Responsive split-screen desktop and thumb-friendly mobile layout with warm espresso design tokens.',
      },
      {
        title: 'Fredoka, Nunito & Noto Serif',
        role: 'Rounded display headings, crisp body text, and bold italic serif for poetic reveals and font atlases.',
      },
    ],
  },
  {
    name: 'WebGL 2 Typographic Engine',
    items: [
      {
        title: 'Instanced Quads (GLSL 300 es)',
        role: 'Draws thousands of complete “I love you” phrases in 60 languages in a single instanced GPU draw call.',
      },
      {
        title: 'Dual Mipmapped Font Atlases',
        role: '2048×4096 sharp alpha texture plus 512×1024 bloom glow texture with automatic missing-glyph filtering.',
      },
      {
        title: 'Adaptive Auto-Exposure & 3-Spot Detection',
        role: '1.5%–98.5% luminance stretch, median gamma balancing, and variance scan to find faces automatically.',
      },
      {
        title: '32-Second Camera Choreography',
        role: 'Hero letter typing, exponential zoom-out, silk-cloth sway, neon-to-photo transition, and auto spotlight tour.',
      },
    ],
  },
  {
    name: 'Mobile & Desktop Click-and-Hold',
    items: [
      {
        title: 'Critically Damped Spring Physics',
        role: 'Smooth spring zoom (2.8x), pan tracking, Gaussian spotlight falloff, and gentle release back to full portrait.',
      },
      {
        title: 'Unified W3C Pointer Events',
        role: 'Seamless mouse, touch, and stylus drag with setPointerCapture, touch-action: none, and context-menu lock.',
      },
      {
        title: 'Exact Spatial Word Hit-Testing',
        role: 'Instant row/column lookup shows the exact language pill floating neatly above your cursor or thumb.',
      },
      {
        title: 'On-Device Privacy & Export',
        role: '4:5 drag/zoom cropping runs locally on canvas; exports high-resolution PNG and supports Web Share / WhatsApp.',
      },
    ],
  },
];

export const PIPELINE_STEPS: readonly string[] = [
  'Photo upload',
  '4:5 crop canvas',
  'Auto-exposure + 3 spots',
  'Dual font atlas',
  'WebGL 2 instanced shaders',
  'Spring hold & PNG export',
];
