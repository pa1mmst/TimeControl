/* Одна фраза → текст (доска #78). Отдельная программа, а не библиотека внутри сервера:
 * tinyasr при ошибке обрывает весь процесс, и вместе с ним упал бы сервер.
 *
 * asr <модель.tzf> <silero_vad.onnx> <язык>
 * stdin:  4 байта (little-endian) длина подсказки, подсказка UTF-8, дальше звук:
 *         16 кГц, моно, 16 бит. Имена идут через stdin, а не аргументом: аргументы
 *         видны в списке процессов.
 * stdout: JSON-массивы tinyasr [{"text","start","end"}…], по одному в строке. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tinyasr.h"

#define MAX_HINTS (256u * 1024u)
#define MAX_SAMPLES (16000u * 60u)

static int fail(const char *what) {
    fprintf(stderr, "asr: %s\n", what);
    return 1;
}

static void drain(tinyasr_file *f) {
    const char *json;
    while ((json = tinyasr_file_next(f)) != NULL) puts(json);
}

int main(int argc, char **argv) {
    if (argc != 4) return fail("usage: asr model vad lang < hints+pcm");
    unsigned char head[4];
    if (fread(head, 1, 4, stdin) != 4) return fail("no header");
    size_t len = head[0] | head[1] << 8 | head[2] << 16 | (size_t)head[3] << 24;
    if (len > MAX_HINTS) return fail("hints too long");
    char *hints = calloc(len + 1, 1);
    short *raw = malloc(MAX_SAMPLES * sizeof *raw);
    float *pcm = malloc(MAX_SAMPLES * sizeof *pcm);
    if (!hints || !raw || !pcm) return fail("no memory");
    if (fread(hints, 1, len, stdin) != len) return fail("short hints");
    size_t n = fread(raw, sizeof *raw, MAX_SAMPLES, stdin);
    for (size_t i = 0; i < n; i++) pcm[i] = raw[i] / 32768.f;

    char err[512] = "";
    tinyasr_models *m = tinyasr_load_file(argv[1], argv[2], err, sizeof err);
    if (!m) return fail(err);
    tinyasr_set_threads(m, 2);
    tinyasr_file *f = tinyasr_file_new(m, argv[3], 4, err, sizeof err);
    if (!f) return fail(err);
    if (len) tinyasr_file_set_context(f, hints, NULL, NULL, 0);
    tinyasr_file_push(f, pcm, n);
    drain(f);
    tinyasr_file_finish(f);
    drain(f);
    return 0;
}
