/**
 * Zero-dependency column-major linear algebra, analytical ray-quad picking,
 * and raw WebGL2 shader compilation helpers for the Sculpted Paper Valley engine.
 */

export type Mat4 = Float32Array;

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface ScreenRay {
  origin: Vec3Tuple;
  dir: Vec3Tuple;
}

export interface ProjectedPoint {
  screenX: number;
  screenY: number;
  ndcZ: number;
  visible: boolean;
}

export function createMat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

/**
 * Writes a right-handed WebGL orthographic projection matrix into `out`.
 * Maps `[left, right]`, `[bottom, top]`, and `[-near, -far]` cleanly to NDC `[-1, 1]`
 * with zero perspective foreshortening or parallax distortion.
 */
export function mat4Ortho(
  out: Mat4,
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number,
): Mat4 {
  const lr = 1 / (right - left || 1);
  const bt = 1 / (top - bottom || 1);
  const nf = 1 / (near - far || -1);
  out.fill(0);
  out[0] = 2 * lr;
  out[5] = 2 * bt;
  out[10] = 2 * nf;
  out[12] = -(right + left) * lr;
  out[13] = -(top + bottom) * bt;
  out[14] = (far + near) * nf;
  out[15] = 1;
  return out;
}

/**
 * Writes a right-handed WebGL perspective projection matrix into `out`.
 */
export function mat4Perspective(
  out: Mat4,
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
): Mat4 {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(0.1, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

/**
 * Writes a right-handed lookAt view matrix into `out`.
 */
export function mat4LookAt(
  out: Mat4,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  upX = 0,
  upY = 1,
  upZ = 0,
): Mat4 {
  let zx = eyeX - targetX;
  let zy = eyeY - targetY;
  let zz = eyeZ - targetZ;
  let len = Math.hypot(zx, zy, zz);
  if (len < 1e-6) {
    zz = 1;
    len = 1;
  }
  zx /= len;
  zy /= len;
  zz /= len;

  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-6) {
    xx = 1;
    xy = 0;
    xz = 0;
  } else {
    xx /= len;
    xy /= len;
    xz /= len;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;

  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;

  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;

  out[12] = -(xx * eyeX + xy * eyeY + xz * eyeZ);
  out[13] = -(yx * eyeX + yy * eyeY + yz * eyeZ);
  out[14] = -(zx * eyeX + zy * eyeY + zz * eyeZ);
  out[15] = 1;
  return out;
}

/**
 * Column-major matrix product `out = a * b`. Safe when `out` is distinct from `a` and `b`.
 */
export function mat4Multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

/**
 * Computes the inverse of a 4x4 column-major matrix into `out`.
 * Returns `false` if the matrix is singular.
 */
export function mat4Invert(out: Mat4, m: Mat4): boolean {
  const m00 = m[0];
  const m01 = m[1];
  const m02 = m[2];
  const m03 = m[3];
  const m10 = m[4];
  const m11 = m[5];
  const m12 = m[6];
  const m13 = m[7];
  const m20 = m[8];
  const m21 = m[9];
  const m22 = m[10];
  const m23 = m[11];
  const m30 = m[12];
  const m31 = m[13];
  const m32 = m[14];
  const m33 = m[15];

  const b00 = m00 * m11 - m01 * m10;
  const b01 = m00 * m12 - m02 * m10;
  const b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11;
  const b04 = m01 * m13 - m03 * m11;
  const b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30;
  const b07 = m20 * m32 - m22 * m30;
  const b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31;
  const b10 = m21 * m33 - m23 * m31;
  const b11 = m22 * m33 - m23 * m32;

  const det =
    b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-10) {
    return false;
  }
  const invDet = 1 / det;

  out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * invDet;
  out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * invDet;
  out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * invDet;
  out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * invDet;
  out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * invDet;
  out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * invDet;
  out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * invDet;
  out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * invDet;
  out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * invDet;
  out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * invDet;
  out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * invDet;
  out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * invDet;
  out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * invDet;
  out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * invDet;
  out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * invDet;
  out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * invDet;
  return true;
}

/**
 * Projects a world-space 3D coordinate to 2D CSS pixel coordinates inside `[width, height]`.
 */
export function projectWorldToScreen(
  wx: number,
  wy: number,
  wz: number,
  viewProj: Mat4,
  width: number,
  height: number,
): ProjectedPoint {
  const clipX =
    viewProj[0] * wx + viewProj[4] * wy + viewProj[8] * wz + viewProj[12];
  const clipY =
    viewProj[1] * wx + viewProj[5] * wy + viewProj[9] * wz + viewProj[13];
  const clipZ =
    viewProj[2] * wx + viewProj[6] * wy + viewProj[10] * wz + viewProj[14];
  const clipW =
    viewProj[3] * wx + viewProj[7] * wy + viewProj[11] * wz + viewProj[15];

  if (clipW <= 1e-4) {
    return {screenX: -9999, screenY: -9999, ndcZ: 2, visible: false};
  }

  const ndcX = clipX / clipW;
  const ndcY = clipY / clipW;
  const ndcZ = clipZ / clipW;
  const screenX = (ndcX * 0.5 + 0.5) * width;
  const screenY = (-ndcY * 0.5 + 0.5) * height;
  const visible =
    ndcZ >= -1 &&
    ndcZ <= 1 &&
    screenX >= -140 &&
    screenX <= width + 140 &&
    screenY >= -90 &&
    screenY <= height + 90;

  return {screenX, screenY, ndcZ, visible};
}

/**
 * Unprojects a 2D viewport pointer coordinate into a world-space picking ray.
 */
export function unprojectScreenRay(
  screenX: number,
  screenY: number,
  width: number,
  height: number,
  invViewProj: Mat4,
): ScreenRay {
  const ndcX = (screenX / Math.max(1, width)) * 2 - 1;
  const ndcY = -(screenY / Math.max(1, height)) * 2 + 1;

  const transformNdc = (z: number): Vec3Tuple => {
    const x =
      invViewProj[0] * ndcX +
      invViewProj[4] * ndcY +
      invViewProj[8] * z +
      invViewProj[12];
    const y =
      invViewProj[1] * ndcX +
      invViewProj[5] * ndcY +
      invViewProj[9] * z +
      invViewProj[13];
    const zz =
      invViewProj[2] * ndcX +
      invViewProj[6] * ndcY +
      invViewProj[10] * z +
      invViewProj[14];
    const w =
      invViewProj[3] * ndcX +
      invViewProj[7] * ndcY +
      invViewProj[11] * z +
      invViewProj[15];
    const invW = Math.abs(w) > 1e-6 ? 1 / w : 1;
    return {x: x * invW, y: y * invW, z: zz * invW};
  };

  const nearPt = transformNdc(-1);
  const farPt = transformNdc(1);
  const dx = farPt.x - nearPt.x;
  const dy = farPt.y - nearPt.y;
  const dz = farPt.z - nearPt.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  return {
    origin: nearPt,
    dir: {x: dx / len, y: dy / len, z: dz / len},
  };
}

/**
 * Exact ray intersection against an arbitrary oriented 3D rectangle defined by
 * center `c`, orthonormal axes `right`/`up`, and half extents `halfW`/`halfH`.
 * Returns hit distance along `ray.dir`, or `null` if missed.
 */
export function rayIntersectsOrientedQuad(
  ray: ScreenRay,
  center: Vec3Tuple,
  right: Vec3Tuple,
  up: Vec3Tuple,
  halfW: number,
  halfH: number,
): number | null {
  const nx = right.y * up.z - right.z * up.y;
  const ny = right.z * up.x - right.x * up.z;
  const nz = right.x * up.y - right.y * up.x;

  const denom = ray.dir.x * nx + ray.dir.y * ny + ray.dir.z * nz;
  if (Math.abs(denom) < 1e-5) {
    return null;
  }

  const ox = center.x - ray.origin.x;
  const oy = center.y - ray.origin.y;
  const oz = center.z - ray.origin.z;
  const t = (ox * nx + oy * ny + oz * nz) / denom;
  if (t <= 0) {
    return null;
  }

  const hx = ray.origin.x + ray.dir.x * t - center.x;
  const hy = ray.origin.y + ray.dir.y * t - center.y;
  const hz = ray.origin.z + ray.dir.z * t - center.z;

  const localU = hx * right.x + hy * right.y + hz * right.z;
  const localV = hx * up.x + hy * up.y + hz * up.z;
  if (Math.abs(localU) <= halfW && Math.abs(localV) <= halfH) {
    return t;
  }
  return null;
}

/**
 * Converts a `#RRGGBB` hex string to normalized `[r, g, b]` in `[0, 1]`.
 */
export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const num = Number.parseInt(clean, 16);
  if (!Number.isFinite(num)) {
    return [0.95, 0.93, 0.89];
  }
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

/**
 * Compiles and links a WebGL2 GLSL ES 3.00 shader program, cleaning up shader
 * handles automatically on both success and failure.
 */
export function compileWebGL2Program(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  label: string,
): WebGLProgram {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) {
    if (vs) {
      gl.deleteShader(vs);
    }
    if (fs) {
      gl.deleteShader(fs);
    }
    throw new Error(`Failed to allocate WebGL2 shaders for ${label}`);
  }

  gl.shaderSource(vs, vertexSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs) || 'Unknown vertex shader error';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`WebGL2 vertex shader error (${label}): ${log}`);
  }

  gl.shaderSource(fs, fragmentSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs) || 'Unknown fragment shader error';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`WebGL2 fragment shader error (${label}): ${log}`);
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`Failed to allocate WebGL2 program for ${label}`);
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);

  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link error (${label}): ${log}`);
  }

  return program;
}
