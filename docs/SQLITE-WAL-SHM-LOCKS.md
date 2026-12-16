# SQLite WAL shared-memory lock coordinator

This module implements an in-memory synchronous lock table for SQLite's eight
WAL shared-memory lock slots. It supports shared and exclusive slot locks,
validates operation/mode flags and ranges, checks an entire requested range
before mutating it, and releases all owned slots on handle close.

It is confined to one dedicated worker and one JavaScript agent. It is not
cross-worker or cross-tab coordination, does not map WAL-index pages, does not
implement xShmMap or xShmUnmap, and does not provide persistent shared memory.
xShmBarrier is only a worker-local synchronous sequencing boundary, not a
cross-agent memory fence.

This is not a complete SQLite WAL VFS. Real SQLite runtime integration and
browser tests must establish VFS call sequences, lock ownership, shared-memory
mapping, durability and crash behavior before production use.
