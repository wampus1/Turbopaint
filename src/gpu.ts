// Is the browser drawing on the GPU, or on the CPU (no GPU, a blocked graphics driver, a remote desktop…)?
// On the CPU, every "layer" the browser keeps separately has to be blended by the CPU on every frame, so
// the tricks that make the GPU fast (promoting the drawing's layers so moving them costs nothing) make
// things slower. TurboPaint checks once at startup and adapts, and tells you, since updating or enabling
// the graphics driver is by far the biggest speed-up in that case.
export interface GpuInfo { software: boolean; renderer: string }
function detect(): GpuInfo {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return { software: true, renderer: 'no WebGL' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { software: /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(renderer), renderer };
  } catch { return { software: false, renderer: 'unknown' }; }
}
export const gpu: GpuInfo = detect();
// testing hook: treat this machine as having a GPU (exercises the GPU drawing paths on a CPU-only machine)
try { if (localStorage.getItem('tp-render') === 'gpu') gpu.software = false; } catch { /* storage unavailable */ }
// CPU drawing: don't promote the drawing's layers (see styles.css [data-render="cpu"]; an attribute, as the
// theme code owns the root element's classes)
if (gpu.software) document.documentElement.dataset.render = 'cpu';
(window as any).tpGpu = gpu;
