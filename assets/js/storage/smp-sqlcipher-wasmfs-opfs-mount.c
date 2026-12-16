/*
 * Minimal C bridge for Emscripten WasmFS' OPFS backend.
 *
 * This function must be invoked from a dedicated browser worker. It mounts
 * OPFS at /pfcc-simplex so SQLCipher's normal POSIX file I/O can use it.
 * It is not a SQLite VFS and does not provide encryption by itself.
 */
#include <emscripten/threading.h>
#include <emscripten/wasmfs.h>

static int pfcc_opfs_mount_state = 0;

int pfcc_sqlcipher_opfs_mount(void) {
  backend_t backend;
  int result;

  if (emscripten_is_main_browser_thread()) {
    return -1;
  }

  if (pfcc_opfs_mount_state == 1) {
    return 0;
  }
  if (pfcc_opfs_mount_state != 0) {
    return -2;
  }

  pfcc_opfs_mount_state = 2;
  backend = wasmfs_create_opfs_backend();
  if (backend == 0) {
    pfcc_opfs_mount_state = -1;
    return -3;
  }

  result = wasmfs_create_directory("/pfcc-simplex", 0700, backend);
  if (result != 0) {
    pfcc_opfs_mount_state = -1;
    return result;
  }

  pfcc_opfs_mount_state = 1;
  return 0;
}
