{-# LANGUAGE ScopedTypeVariables #-}

-- | Exception-safe, per-identity lifecycle boundary for the native Agent.
--
-- The caller supplies the official SimpleX store/client constructors and
-- destructors. This module owns their ordering and guarantees reverse-order
-- cleanup. It intentionally does not invent key derivation or relay config.
module SimplexAgentBridge.RuntimeLifecycle
  ( withSerializedAgentRuntime,
  )
where

import Control.Concurrent.MVar (MVar, withMVar)
import Control.Exception (bracket)

-- | Serialize the complete lifetime of one identity's runtime and acquire
-- resources in dependency order:
--
--   store -> Agent client -> application action
--
-- Release is strictly reversed:
--
--   disconnect Agent client -> close store
--
-- The lock must be a stable MVar dedicated to one opaque identity. Different
-- identities should use different locks. The caller must not expose the lock
-- or native resources to browser code.
--
-- 'bracket' masks asynchronous exceptions during acquisition/release and
-- runs cleanup if Agent startup or the application action fails. If Agent
-- startup fails, the already-open store is still closed.
withSerializedAgentRuntime
  :: MVar ()
  -> IO store
  -> (store -> IO agent)
  -> (agent -> IO ())
  -> (store -> IO ())
  -> (store -> agent -> IO result)
  -> IO result
withSerializedAgentRuntime identityLock openStore startAgent stopAgent closeStore useRuntime =
  withMVar identityLock $ \_ ->
    bracket openStore closeStore $ \store ->
      bracket (startAgent store) stopAgent $ \agent ->
        useRuntime store agent
