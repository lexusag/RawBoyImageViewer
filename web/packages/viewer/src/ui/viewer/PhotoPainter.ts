import type { LoadedImage } from '../../imaging/index.ts';
import { ClipWarning, CropRect, DesignTokens, type Rect2D } from '../../kit/index.ts';

/** The sharpening after the downscale to fit, 0 for none: the Mac app's `FitScaler.sharpness`. More puts halos on edges. */
const SHARPNESS = 0.3;
/** Its reach in pixels. */
const SHARPEN_RADIUS = 0.8;
/** A full-size photo is a grid of textures this large, handed over one per frame, so that a large one doesn't stop the screen. */
const TILE = 2048;

const VERTEX = `#version 300 es
uniform vec4 uTarget; // left, top, right, bottom in clip space
uniform vec4 uSource; // the same corners in the texture
out vec2 vAt;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vAt = mix(uSource.xy, uSource.zw, corner);
  gl_Position = vec4(mix(uTarget.xy, uTarget.zw, corner), 0, 1);
}`;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uImage;
in vec2 vAt;
out vec4 result;
vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}`;

/** The photo as it is, from linear light to the screen's sRGB. */
const DRAW = `${HEADER}
void main() {
  vec4 c = texture(uImage, vAt);
  result = vec4(encode(c.rgb), c.a);
}`;

/** One direction of a Lanczos-3 downscale, in linear light as the Mac app's; [vAt] is in texels of the source. */
const LANCZOS = `${HEADER}
uniform ivec2 uAlong;
uniform float uScale; // source texels per result pixel
uniform ivec2 uRange; // the first and last texel that may be read
const float PI = 3.14159265359;
float lanczos(float x) {
  if (abs(x) < 1e-4) return 1.0;
  if (abs(x) >= 3.0) return 0.0;
  float a = PI * x;
  return 3.0 * sin(a) * sin(a / 3.0) / (a * a);
}
void main() {
  vec2 along = vec2(uAlong);
  float centre = dot(vAt, along);
  ivec2 across = ivec2(floor(vAt)) * (1 - uAlong);
  float stretch = max(uScale, 1.0);
  vec4 sum = vec4(0);
  float weights = 0.0;
  for (int i = int(floor(centre - 3.0 * stretch)); i <= int(ceil(centre + 3.0 * stretch)); i++) {
    float w = lanczos((float(i) + 0.5 - centre) / stretch);
    sum += w * texelFetch(uImage, across + uAlong * clamp(i, uRange.x, uRange.y), 0);
    weights += w;
  }
  result = sum / weights;
}`;

/** Sharpens brightness only, and leaves linear light. */
const SHARPEN = `${HEADER}
uniform vec2 uKernel; // the weights of the centre and of a neighbour, along one direction
uniform float uAmount;
void main() {
  ivec2 at = ivec2(vAt), last = textureSize(uImage, 0) - 1;
  vec4 c = texelFetch(uImage, at, 0);
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  float blurred = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float w = (x == 0 ? uKernel.x : uKernel.y) * (y == 0 ? uKernel.x : uKernel.y);
    blurred += w * dot(texelFetch(uImage, clamp(at + ivec2(x, y), ivec2(0), last), 0).rgb, LUMA);
  }
  result = vec4(encode(c.rgb + uAmount * (dot(c.rgb, LUMA) - blurred)), c.a);
}`;

/** RawBoy's clipping warning over the photo: the share of a pixel's texels with a channel at 255 red, with all at 1 or below blue. */
const CLIPPING = `${HEADER}
uniform vec2 uStep; // texels per pixel of the screen
const int MOST = 8;
void main() {
  ivec2 count = clamp(ivec2(ceil(uStep - 0.001)), ivec2(1), ivec2(MOST));
  ivec2 last = textureSize(uImage, 0) - 1;
  vec2 clipped = vec2(0);
  for (int y = 0; y < count.y; y++) for (int x = 0; x < count.x; x++) {
    vec2 at = vAt + uStep * ((vec2(x, y) + 0.5) / vec2(count) - 0.5);
    vec3 c = texelFetch(uImage, clamp(ivec2(floor(at)), ivec2(0), last), 0).rgb;
    float brightest = max(c.r, max(c.g, c.b));
    // In linear light: 255, and between 1 and 2.
    if (brightest > 0.9999) clipped.x += 1.0;
    else if (brightest < 0.00045) clipped.y += 1.0;
  }
  clipped /= float(count.x * count.y);
  result = vec4(clipped.x * HIGHLIGHT + clipped.y * SHADOW, clipped.x + clipped.y);
}`.replace('HIGHLIGHT', vec3(ClipWarning.highlightColour)).replace('SHADOW', vec3(ClipWarning.shadowColour));

function vec3(colour: readonly number[]): string {
  return `vec3(${colour.map((c) => (c / 255).toFixed(4)).join()})`;
}

interface Program {
  use(): void;
  at(name: string): WebGLUniformLocation | null;
}

interface Tile {
  texture: WebGLTexture;
  /** What it shows of the photo, in its pixels; the texture has one more on each side that has a neighbour. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The pixels in the texture before those. */
  before: { x: number; y: number };
  size: { width: number; height: number };
}

type Quad = readonly [left: number, top: number, right: number, bottom: number];

const INK = [1, 3, 5].map((at) => parseInt(DesignTokens.colour.inkBlack.slice(at, at + 2), 16) / 255);

/**
 * Draws the photo with WebGL. Fitted, it is drawn pixel for pixel from a copy made for exactly that size (Lanczos-3 and light
 * sharpening, the Mac app's `FitScaler`): the graphics card's own filters blur a downscale. Zoomed in, from the preview until
 * the full-size photo is there; past 1:1 pixels show as pixels.
 *
 * It keeps its own copy of what it is given: the images may be released once a call returned.
 */
export class PhotoPainter {
  private readonly gl: WebGL2RenderingContext;
  private readonly draws: Program;
  private readonly lanczos: Program;
  private readonly sharpens: Program;
  private readonly clipping: Program;
  private readonly between: GLenum;
  private preview: { image: LoadedImage; tiles: Tile[] } | null = null;
  private full: { image: LoadedImage; tiles: Tile[]; waiting: Omit<Tile, 'texture'>[] } | null = null;
  private fit: { texture: WebGLTexture; of: string } | null = null;

  /** Throws where there is no WebGL 2. */
  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('No WebGL 2');
    this.gl = gl;
    // Half floats keep what lies beyond white between the two directions; everything since 2012 has them.
    this.between = gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float') ? gl.RGBA16F : gl.SRGB8_ALPHA8;
    this.draws = this.program(DRAW);
    this.lanczos = this.program(LANCZOS);
    this.sharpens = this.program(SHARPEN);
    this.clipping = this.program(CLIPPING);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  dispose(): void {
    this.setPreview(null);
    // What is left goes with the context, now rather than when the canvas is collected.
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  /** Whether [image] is what is shown; undefined while there is nothing. */
  shows(image: LoadedImage): boolean | undefined {
    return this.preview ? this.preview.image === image : undefined;
  }

  /** The photo to show, at about the display's size; null for none. */
  setPreview(image: LoadedImage | null): void {
    if (image === (this.preview?.image ?? null)) return;
    this.setFull(null);
    this.free(this.preview?.tiles);
    if (this.fit) this.gl.deleteTexture(this.fit.texture);
    this.fit = null;
    if (!image) {
      this.preview = null;
      return;
    }
    const whole = { x: 0, y: 0, width: image.width, height: image.height };
    this.preview = { image, tiles: [{ ...whole, before: { x: 0, y: 0 }, size: image, texture: this.upload(image, whole) }] };
  }

  /** The same photo with every pixel; call [uploadMore] until it is there. */
  setFull(image: LoadedImage | null): void {
    if (image === (this.full?.image ?? null)) return;
    this.free(this.full?.tiles);
    this.full = image && { image, tiles: [], waiting: tilesOf(image) };
  }

  /** Hands over another part of the full-size photo, which must not be released before; false once all of it is there. */
  uploadMore(): boolean {
    const next = this.full?.waiting.pop();
    if (!this.full || !next) return false;
    const { x, y } = next.before;
    this.full.tiles.push({ ...next, texture: this.upload(this.full.image, { x: next.x - x, y: next.y - y, ...next.size }) });
    return true;
  }

  /** Draws [crop] of the photo into [frame] (device pixels of the canvas, from the top left), and where it is clipped if asked. */
  draw(frame: Rect2D | null, crop: CropRect, isFit: boolean, showClipping = false): void {
    const { gl, canvas, preview, full } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(INK[0], INK[1], INK[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!frame || !preview) return;
    const { image } = preview;
    const isDownscale = frame.width < image.width * CropRect.width(crop) * 0.999;
    if (isFit && isDownscale) {
      const texture = this.fitted(frame, crop);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      this.copy(texture, frame);
      if (showClipping) this.drawTiles(this.clipping, preview, frame, crop);
      return;
    }
    // Smaller than the preview, that is the better source: the full-size photo would lose lines.
    const source = full?.waiting.length === 0 && !isDownscale ? full : preview;
    this.drawTiles(this.draws, source, frame, crop);
    if (showClipping) this.drawTiles(this.clipping, source, frame, crop);
  }

  /** Lays [program]'s picture of the [tiles] over [frame], blended. */
  private drawTiles(program: Program, { image: size, tiles }: { image: LoadedImage; tiles: readonly Tile[] }, frame: Rect2D, crop: CropRect): void {
    const { gl, canvas } = this;
    const [scaleX, scaleY] = [frame.width / (size.width * CropRect.width(crop)), frame.height / (size.height * CropRect.height(crop))];
    program.use();
    // The warning counts texels, the photo is filtered between them.
    const inTexels = program === this.clipping;
    if (inTexels) gl.uniform2f(program.at('uStep'), 1 / scaleX, 1 / scaleY);
    gl.enable(gl.BLEND);
    // Only what the crop leaves.
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(frame.x, canvas.height - frame.y - frame.height, frame.width, frame.height);
    const filter = size.isFullResolution && scaleX > 1.01 ? gl.NEAREST : gl.LINEAR;
    for (const tile of tiles) {
      const left = frame.x + (tile.x - crop.left * size.width) * scaleX;
      const top = frame.y + (tile.y - crop.top * size.height) * scaleY;
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      const { before } = tile;
      const { width, height } = inTexels ? { width: 1, height: 1 } : tile.size;
      this.quad(
        program, [left, top, left + tile.width * scaleX, top + tile.height * scaleY],
        [before.x / width, before.y / height, (before.x + tile.width) / width, (before.y + tile.height) / height],
      );
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
  }

  /** The photo resampled to the pixels it takes, made once for each size. */
  private fitted({ width, height }: Rect2D, crop: CropRect): WebGLTexture {
    const { gl } = this;
    const { image, tiles: [{ texture }] } = this.preview!;
    const of = [width, height, ...Object.values(crop)].join();
    if (this.fit?.of === of) return this.fit.texture;
    if (this.fit) gl.deleteTexture(this.fit.texture);
    const [left, right] = [Math.round(crop.left * image.width), Math.round(crop.right * image.width)];
    const [top, bottom] = [Math.round(crop.top * image.height), Math.round(crop.bottom * image.height)];

    // Across, then down; framebuffers are filled from the photo's top, so rows stay in order.
    const across = this.empty(this.between, width, bottom - top);
    this.lanczos.use();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform2i(this.lanczos.at('uAlong'), 1, 0);
    gl.uniform1f(this.lanczos.at('uScale'), (right - left) / width);
    gl.uniform2i(this.lanczos.at('uRange'), left, right - 1);
    this.fill(this.lanczos, across, width, bottom - top, [left, top, right, bottom]);

    const down = this.empty(this.between, width, height);
    gl.bindTexture(gl.TEXTURE_2D, across);
    gl.uniform2i(this.lanczos.at('uAlong'), 0, 1);
    gl.uniform1f(this.lanczos.at('uScale'), (bottom - top) / height);
    gl.uniform2i(this.lanczos.at('uRange'), 0, bottom - top - 1);
    this.fill(this.lanczos, down, width, height, [0, 0, width, bottom - top]);

    // Linear light needs more than 8 bits in the shadows: the sharpened picture is encoded, and drawn as it is.
    const sharp = this.empty(gl.RGBA8, width, height);
    const neighbour = Math.exp(-1 / (2 * SHARPEN_RADIUS ** 2));
    this.sharpens.use();
    gl.bindTexture(gl.TEXTURE_2D, down);
    gl.uniform2f(this.sharpens.at('uKernel'), 1 / (1 + 2 * neighbour), neighbour / (1 + 2 * neighbour));
    gl.uniform1f(this.sharpens.at('uAmount'), SHARPNESS);
    this.fill(this.sharpens, sharp, width, height, [0, 0, width, height]);
    gl.deleteTexture(across);
    gl.deleteTexture(down);
    this.fit = { texture: sharp, of };
    return sharp;
  }

  /** Copies [texture], as large as [frame], onto the canvas without any filter. */
  private copy(texture: WebGLTexture, frame: Rect2D): void {
    const { gl, canvas } = this;
    const reading = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, reading);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const [bottom, top] = [canvas.height - frame.y - frame.height, canvas.height - frame.y];
    gl.blitFramebuffer(0, 0, frame.width, frame.height, frame.x, top, frame.x + frame.width, bottom, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteFramebuffer(reading);
  }

  private fill(program: Program, target: WebGLTexture, width: number, height: number, source: Quad): void {
    const { gl } = this;
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, width, height);
    gl.uniform4f(program.at('uTarget'), -1, -1, 1, 1);
    gl.uniform4f(program.at('uSource'), ...source);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(buffer);
  }

  private quad(program: Program, [left, top, right, bottom]: Quad, source: Quad): void {
    const { gl, canvas: { width, height } } = this;
    gl.uniform4f(program.at('uTarget'), (left / width) * 2 - 1, 1 - (top / height) * 2, (right / width) * 2 - 1, 1 - (bottom / height) * 2);
    gl.uniform4f(program.at('uSource'), ...source);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private empty(format: GLenum, width: number, height: number): WebGLTexture {
    const { gl } = this;
    const texture = this.texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    return texture;
  }

  /** [part] of [image] as a texture that reads as linear light. */
  private upload({ pixels, width }: LoadedImage, part: Rect2D): WebGLTexture {
    const { gl } = this;
    const texture = this.texture();
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, width);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, part.x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, part.y);
    const size = [part.width, part.height] as const;
    if (pixels instanceof Uint8Array) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, ...size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, ...size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    return texture;
  }

  private free(tiles: readonly Tile[] = []): void {
    for (const { texture } of tiles) this.gl.deleteTexture(texture);
  }

  private texture(): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return texture;
  }

  private program(fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader));
      throw new Error(`Shader: ${[gl.getProgramInfoLog(program), ...logs].filter(Boolean).join('; ')}`);
    }
    const places = new Map<string, WebGLUniformLocation | null>();
    return {
      use: () => gl.useProgram(program),
      at: (name) => {
        if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
        return places.get(name)!;
      },
    };
  }
}

/** The grid of textures for a photo [width] × [height]; the last is handed over first. */
function tilesOf({ width, height }: { width: number; height: number }): Omit<Tile, 'texture'>[] {
  // One pixel of each neighbour, for the filter at the seams.
  const step = TILE - 2;
  const tiles: Omit<Tile, 'texture'>[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const [w, h] = [Math.min(step, width - x), Math.min(step, height - y)];
      const before = { x: x > 0 ? 1 : 0, y: y > 0 ? 1 : 0 };
      const after = { x: x + w < width ? 1 : 0, y: y + h < height ? 1 : 0 };
      tiles.push({ x, y, width: w, height: h, before, size: { width: before.x + w + after.x, height: before.y + h + after.y } });
    }
  }
  return tiles;
}
