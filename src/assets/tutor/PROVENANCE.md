# Pikachu character provenance

`pikachu.glb` is original fan-art geometry authored for Japanese Composer with `scripts/build-pikachu.py`. The script constructs the head, pear-shaped body, tapered ears, painted cheeks, glossy eyes, paws, and beveled lightning-bolt tail. No downloaded character mesh, extracted game asset, MPFB body, or external texture is included.

Pikachu is a Pokémon character. Creating this mesh does not grant rights to the underlying character or place it in the public domain.

- Authoring: Blender 4.5.3 LTS; `scripts/build-pikachu.py` generates an editable `.blend`, uncompressed GLB, and studio preview.
- Optimization: glTF Transform 4.5.0 and Meshopt; `scripts/optimize-tutor-characters.js` produces the bundled GLB.
- Articulation: 15 viseme targets on `Head`, `Mouth`, and `Tongue`; articulated head, ear, paw, tail, and eye pivots. The model has no humanoid skeleton.
- Materials: locally defined yellow satin, charcoal ear tips, glassy dark eyes, vermilion cheeks, and soft coral tongue. The browser supplies studio lights and environment reflections.
- Live2D 2.5D runtime artwork & Kyoto environments: `pikachu-live-body.webp`, `pikachu-live-tail.webp`, `pikachu-live-faces.webp` (pixel-locked neutral, blink, happy, `/aa/`, `/O/`, and `/E/` expression atlas), `stage-kyoto-day.webp`, `stage-kyoto-night.webp`, plus `pikachu.webp` and `pikachu-thumb.webp`, compiled into optimized WebP assets by `scripts/build-pikachu-live2d-assets.mjs`.
- Preview voice: AI-generated Japanese recording from `gpt-4o-mini-tts-2025-12-15`, voice marin. `preview-ja.json` records its input and generation time. It is independent of the character and does not imitate a Pokémon actor.
- Runtime speech animation: local HeadAudio analysis driving the WebGL2 Live2D GPU mesh-deformation shader in `src/tutor-avatar-renderer.js`; see `src/vendor/headaudio/PROVENANCE.md` and `THIRD_PARTY_NOTICES.md` for the code license and classifier changes.

Blender and the optimizer are authoring tools, not production runtime dependencies.
