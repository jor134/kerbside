// Ray casting for bake_light.py: sun shadow and open sky, at the models' corners and over a map of the ground.
// gcc -O3 -march=native -fno-math-errno -fopenmp -shared -fPIC bake_light.c -o /tmp/bake_light.so -lm
#include <stdlib.h>
#include <math.h>
#include <stdint.h>
#include <string.h>
typedef struct { float lo[3], hi[3]; int a, n; } Node; // n>0: leaf, triangles a..a+n; n=0: children a, a+1
typedef struct { float v0[3], e1[3], e2[3]; float uv[6]; int tex; int cls; } Tri; // tex -1 solid; cls 1 things, 2 ground that casts shadows, 4 terrain that doesn't
static Tri *T; static Node *N; static int nn; static int nT;
static const uint8_t **TX; static const int *TW, *TH;
static float *cen; static int *ord;
static void bounds(Node *q, const float *V) {
  for (int k = 0; k < 3; k++) { q->lo[k] = 1e30f; q->hi[k] = -1e30f; }
  for (int i = q->a; i < q->a + q->n; i++) for (int c = 0; c < 3; c++) for (int k = 0; k < 3; k++) { float x = V[ord[i] * 9 + c * 3 + k]; if (x < q->lo[k]) q->lo[k] = x; if (x > q->hi[k]) q->hi[k] = x; }
}
static float area(const float *lo, const float *hi) { float x = hi[0] - lo[0], y = hi[1] - lo[1], z = hi[2] - lo[2]; return x < 0 ? 0 : x * y + y * z + z * x; }
static void split(int id, const float *V) {
  Node *q = &N[id]; if (q->n <= 4) return;
  enum { BN = 16 }; float clo[3] = {1e30f, 1e30f, 1e30f}, chi[3] = {-1e30f, -1e30f, -1e30f};
  for (int i = q->a; i < q->a + q->n; i++) for (int k = 0; k < 3; k++) { float x = cen[ord[i] * 3 + k]; if (x < clo[k]) clo[k] = x; if (x > chi[k]) chi[k] = x; }
  float best = 1e38f; int bk = -1, bb = 0;
  for (int k = 0; k < 3; k++) { float w = chi[k] - clo[k]; if (w < 1e-5f) continue;
    float lo[BN][3], hi[BN][3]; int cn[BN] = {0}; for (int b = 0; b < BN; b++) for (int c = 0; c < 3; c++) { lo[b][c] = 1e30f; hi[b][c] = -1e30f; }
    for (int i = q->a; i < q->a + q->n; i++) { int t = ord[i], b = (int)((cen[t * 3 + k] - clo[k]) / w * BN * 0.9999f); cn[b]++;
      for (int c = 0; c < 9; c++) { float x = V[t * 9 + c]; if (x < lo[b][c % 3]) lo[b][c % 3] = x; if (x > hi[b][c % 3]) hi[b][c % 3] = x; } }
    float ra[BN]; int rn[BN]; float l[3] = {1e30f, 1e30f, 1e30f}, h[3] = {-1e30f, -1e30f, -1e30f}; int n = 0;
    for (int b = BN - 1; b > 0; b--) { for (int c = 0; c < 3; c++) { if (lo[b][c] < l[c]) l[c] = lo[b][c]; if (hi[b][c] > h[c]) h[c] = hi[b][c]; } n += cn[b]; ra[b] = area(l, h); rn[b] = n; }
    for (int c = 0; c < 3; c++) { l[c] = 1e30f; h[c] = -1e30f; } n = 0;
    for (int b = 0; b < BN - 1; b++) { for (int c = 0; c < 3; c++) { if (lo[b][c] < l[c]) l[c] = lo[b][c]; if (hi[b][c] > h[c]) h[c] = hi[b][c]; } n += cn[b]; if (!n || !rn[b + 1]) continue; float s = area(l, h) * n + ra[b + 1] * rn[b + 1]; if (s < best) { best = s; bk = k; bb = b; } }
  }
  int m = q->a; if (bk < 0) m = q->a + q->n / 2;
  else { float w = chi[bk] - clo[bk]; for (int i = q->a; i < q->a + q->n; i++) { int b = (int)((cen[ord[i] * 3 + bk] - clo[bk]) / w * BN * 0.9999f); if (b <= bb) { int t = ord[i]; ord[i] = ord[m]; ord[m++] = t; } } }
  int a = q->a, n = q->n, c = nn; nn += 2; q->a = c; q->n = 0;
  N[c].a = a; N[c].n = m - a; N[c + 1].a = m; N[c + 1].n = a + n - m; bounds(&N[c], V); bounds(&N[c + 1], V); split(c, V); split(c + 1, V);
}
void build(int n, const float *V, const float *UV, const int *tex, const int *cls, const uint8_t **tx, const int *tw, const int *th) {
  nT = n; TX = tx; TW = tw; TH = th; ord = malloc(4L * n); cen = malloc(12L * n); N = malloc(sizeof(Node) * 2L * n + 64);
  for (int i = 0; i < n; i++) { ord[i] = i; for (int k = 0; k < 3; k++) cen[i * 3 + k] = (V[i * 9 + k] + V[i * 9 + 3 + k] + V[i * 9 + 6 + k]) / 3; }
  nn = 1; N[0].a = 0; N[0].n = n; bounds(&N[0], V); split(0, V);
  T = malloc(sizeof(Tri) * (long)n);
  for (int i = 0; i < n; i++) { int t = ord[i]; const float *v = V + t * 9L; for (int k = 0; k < 3; k++) { T[i].v0[k] = v[k]; T[i].e1[k] = v[3 + k] - v[k]; T[i].e2[k] = v[6 + k] - v[k]; } memcpy(T[i].uv, UV + t * 6L, 24); T[i].tex = tex[t]; T[i].cls = cls[t]; }
}
// first hit (any = 1: any hit) between tmin and tmax among triangles whose class has a bit of mask; returns the distance or -1
static float cast(const float *o, const float *d, float tmin, float tmax, int mask, int any, int *hit, float *hu, float *hv) {
  float inv[3]; for (int k = 0; k < 3; k++) inv[k] = 1.f / (fabsf(d[k]) < 1e-9f ? 1e-9f : d[k]);
  int st[64], sp = 0; st[sp++] = 0; float best = tmax; int found = 0;
  while (sp) { Node *q = &N[st[--sp]]; float a = tmin, b = best;
    for (int k = 0; k < 3; k++) { float t0 = (q->lo[k] - o[k]) * inv[k], t1 = (q->hi[k] - o[k]) * inv[k]; if (t0 > t1) { float t = t0; t0 = t1; t1 = t; } if (t0 > a) a = t0; if (t1 < b) b = t1; }
    if (a > b * 1.00001f + 1e-5f) continue;
    if (!q->n) { int c = q->a; Node *l = &N[c], *r = &N[c + 1]; float dl = 0, dr = 0; for (int k = 0; k < 3; k++) { dl += (l->lo[k] + l->hi[k]) * d[k]; dr += (r->lo[k] + r->hi[k]) * d[k]; } if (dl < dr) { st[sp++] = c + 1; st[sp++] = c; } else { st[sp++] = c; st[sp++] = c + 1; } continue; }
    for (int i = q->a; i < q->a + q->n; i++) { Tri *t = &T[i]; if (!(t->cls & mask)) continue;
      float px = d[1] * t->e2[2] - d[2] * t->e2[1], py = d[2] * t->e2[0] - d[0] * t->e2[2], pz = d[0] * t->e2[1] - d[1] * t->e2[0], det = t->e1[0] * px + t->e1[1] * py + t->e1[2] * pz; if (fabsf(det) < 1e-12f) continue;
      float id = 1 / det, sx = o[0] - t->v0[0], sy = o[1] - t->v0[1], sz = o[2] - t->v0[2], u = (sx * px + sy * py + sz * pz) * id; if (u < 0 || u > 1) continue;
      float qx = sy * t->e1[2] - sz * t->e1[1], qy = sz * t->e1[0] - sx * t->e1[2], qz = sx * t->e1[1] - sy * t->e1[0], v = (d[0] * qx + d[1] * qy + d[2] * qz) * id; if (v < 0 || u + v > 1) continue;
      float tt = (t->e2[0] * qx + t->e2[1] * qy + t->e2[2] * qz) * id; if (tt < tmin || tt >= best) continue;
      if (t->tex >= 0) { float w = 1 - u - v, tu = t->uv[0] * w + t->uv[2] * u + t->uv[4] * v, tv = t->uv[1] * w + t->uv[3] * u + t->uv[5] * v; tu -= floorf(tu); tv -= floorf(tv); int W = TW[t->tex], H = TH[t->tex], x = (int)(tu * W), y = (int)(tv * H); if (x >= W) x = W - 1; if (y >= H) y = H - 1; if (TX[t->tex][y * W + x] < 128) continue; }
      best = tt; found = 1; if (hit) { *hit = i; *hu = u; *hv = v; } if (any) return tt; } }
  return found ? best : -1;
}
static inline uint32_t rn(uint32_t *s) { uint32_t x = *s; x ^= x << 13; x ^= x >> 17; x ^= x << 5; return *s = x; }
static inline float rf(uint32_t *s) { return (rn(s) >> 8) / 16777216.f; }
static void basis(const float *n, float *a, float *b) { if (fabsf(n[1]) < 0.9f) { a[0] = n[2]; a[1] = 0; a[2] = -n[0]; } else { a[0] = 0; a[1] = -n[2]; a[2] = n[1]; } float l = 1 / sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); a[0] *= l; a[1] *= l; a[2] *= l; b[0] = n[1] * a[2] - n[2] * a[1]; b[1] = n[2] * a[0] - n[0] * a[2]; b[2] = n[0] * a[1] - n[1] * a[0]; }
// share of the light from around a surface that gets in: rays spread over its half of the sky; one that hits something
// within reach is dark, less so the further off it is (the thing it hits gives back some light)
static float sky(const float *p, const float *n, int rays, float reach, uint32_t *s) {
  float a[3], b[3]; basis(n, a, b); float o[3] = {p[0] + n[0] * 0.04f, p[1] + n[1] * 0.04f, p[2] + n[2] * 0.04f}, sum = 0, r0 = rf(s), r1 = rf(s);
  for (int i = 0; i < rays; i++) { float u = (i + r0) / rays, f = 6.2831853f * (i * 0.61803399f + r1), r = sqrtf(u), z = sqrtf(1 - u), d[3]; for (int k = 0; k < 3; k++) d[k] = a[k] * r * cosf(f) + b[k] * r * sinf(f) + n[k] * z;
    float t = cast(o, d, 0, reach, 3, 0, 0, 0, 0); sum += t < 0 ? 1 : 0.12f + 0.5f * (t / reach); }
  return sum / rays;
}
static float sunlit(const float *p, const float *S, float soft, uint32_t *s) { float d[3]; for (int k = 0; k < 3; k++) d[k] = S[k] + (rf(s) - 0.5f) * soft; return cast(p, d, 0.03f, 900, 3, 1, 0, 0, 0) < 0 ? 1 : 0; }
// corners: every triangle is sampled over its face and the answers shared out to its corners. out: sum sky, sum sun, weight
void corners(int n, const float *V, const float *VN, const int *cut, const float *S, int rays, float reach, float *out) {
#pragma omp parallel for schedule(dynamic, 512)
  for (int i = 0; i < n; i++) { const float *v = V + i * 9L, *m = VN + i * 9L; uint32_t s = 2654435761u * (i + 1) | 1; float e1[3], e2[3], g[3]; for (int k = 0; k < 3; k++) { e1[k] = v[3 + k] - v[k]; e2[k] = v[6 + k] - v[k]; }
    g[0] = e1[1] * e2[2] - e1[2] * e2[1]; g[1] = e1[2] * e2[0] - e1[0] * e2[2]; g[2] = e1[0] * e2[1] - e1[1] * e2[0]; float ar = sqrtf(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]); if (ar < 1e-9f) continue; for (int k = 0; k < 3; k++) g[k] /= ar;
    if (g[0] * (m[0] + m[3] + m[6]) + g[1] * (m[1] + m[4] + m[7]) + g[2] * (m[2] + m[5] + m[8]) < 0) for (int k = 0; k < 3; k++) g[k] = -g[k];
    int ns = 3 + (int)(ar * 0.5f / 1.5f); if (ns > 40) ns = 40;
    for (int q = 0; q < ns; q++) { float w[3]; // near each corner first, then all over
      if (q < 3) { w[0] = w[1] = w[2] = 0.12f; w[q] = 0.76f; } else { float u = rf(&s), t = rf(&s); if (u + t > 1) { u = 1 - u; t = 1 - t; } w[0] = 1 - u - t; w[1] = u; w[2] = t; }
      float p[3]; for (int k = 0; k < 3; k++) p[k] = v[k] * w[0] + v[3 + k] * w[1] + v[6 + k] * w[2];
      float ng[3] = {-g[0], -g[1], -g[2]}, a = sky(p, g, rays, reach, &s); if (cut[i]) a = 0.5f * (a + sky(p, ng, rays, reach, &s)); else if (a < 0.14f) { float b = sky(p, ng, rays, reach, &s); if (b > a) a = b; }
      float c = g[0] * S[0] + g[1] * S[1] + g[2] * S[2], sg = c < 0 ? -1 : 1, o[3]; for (int k = 0; k < 3; k++) o[k] = p[k] + g[k] * sg * 0.05f; float l = 0.5f * (sunlit(o, S, 0.03f, &s) + sunlit(o, S, 0.03f, &s));
      for (int c2 = 0; c2 < 3; c2++) { float W = w[c2] * ar / ns + 1e-9f; float *O = out + (i * 3L + c2) * 3; O[0] += a * W; O[1] += l * W; O[2] += W; } } }
}
// ground map: for each cell, the ground's height (cast down on ground triangles from top[]) and the share of its area in the sun
void groundsun(int w, int h, float x0, float z0, float cell, const float *top, const float *S, int sub, float *ht, float *sun) {
#pragma omp parallel for schedule(dynamic, 8)
  for (int j = 0; j < h; j++) { uint32_t s = 747796405u * (j + 1) | 1; for (int i = 0; i < w; i++) { long q = (long)j * w + i; float o[3] = {x0 + (i + 0.5f) * cell, top[q], z0 + (j + 0.5f) * cell}, d[3] = {0, -1, 0}; float t = cast(o, d, 0, 80, 6, 0, 0, 0, 0); if (t < 0) { o[1] += 60; t = cast(o, d, 0, 60, 6, 0, 0, 0, 0); } /* ground higher than the road map says: far from the road */ ht[q] = t < 0 ? NAN : o[1] - t; if (t < 0) { sun[q] = 1; continue; }
      float a = 0; for (int k = 0; k < sub; k++) { float p[3] = {x0 + (i + (k % 2 + rf(&s)) * 0.5f) * cell, ht[q] + 0.06f, z0 + (j + (k / 2 % 2 + rf(&s)) * 0.5f) * cell}; a += sunlit(p, S, 0.018f, &s); } sun[q] = a / sub; } }
}
void groundsky(int w, int h, float x0, float z0, float cell, const float *ht, int rays, float reach, float *out) {
#pragma omp parallel for schedule(dynamic, 8)
  for (int j = 0; j < h; j++) { uint32_t s = 747796405u * (j + 7) | 1; for (int i = 0; i < w; i++) { long q = (long)j * w + i; if (isnan(ht[q]) || ht[q] < -1e6f) { out[q] = 1; continue; } float p[3] = {x0 + (i + 0.5f) * cell, ht[q] + 0.05f, z0 + (j + 0.5f) * cell}, n[3] = {0, 1, 0}; out[q] = sky(p, n, rays, reach, &s); } }
}
