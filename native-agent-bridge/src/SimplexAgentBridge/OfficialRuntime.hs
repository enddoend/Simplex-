{-# LANGUAGE ScopedTypeVariables #-}

-- | Thin ownership adapter around the pinned official SimpleX Agent API.
--
-- All cryptographic key derivation and server construction remain the
-- responsibility of the caller. In particular, DBOpts.dbKey must already be
-- a valid ScrubbedBytes key and InitialAgentServers must be fully validated.
module SimplexAgentBridge.OfficialRuntime
  ( withOfficialAgentRuntime,
  )
where

import Control.Concurrent.MVar (MVar, withMVar)
import Control.Exception (bracket)
import Control.Monad.Trans.Except (runExceptT)
import Simplex.Messaging.Agent
  ( AgentClient,
    disconnectAgentClient,
    getSMPAgentClient,
  )
import Simplex.Messaging.Agent.Env.SQLite
  ( AgentConfig,
    InitialAgentServers,
    createAgentStore,
  )
import Simplex.Messaging.Agent.Protocol (AgentErrorType)
import Simplex.Messaging.Agent.Store.SQLite (closeDBStore)
import Simplex.Messaging.Agent.Store.SQLite.Common (DBOpts, DBStore)
import Simplex.Messaging.Agent.Store.Shared
  ( MigrationConfig,
    MigrationError,
  )

-- | Create the official encrypted SQLite store, start the official SimpleX
-- Agent client, run the supplied action, then disconnect the client and close
-- the store in reverse acquisition order.
--
-- The identity lock is held for the entire runtime lifetime. Use one stable
-- lock per opaque local identity; never share it between identities.
--
-- Migration and Agent startup failures remain typed return values. Exceptions
-- from resource creation, the action, or cleanup propagate after bracketed
-- cleanup. This function deliberately does not derive dbKey, choose relay
-- servers, or synthesize TLS/network configuration.
withOfficialAgentRuntime
  :: MVar ()
  -> DBOpts
  -> MigrationConfig
  -> AgentConfig
  -> InitialAgentServers
  -> Bool
  -> (DBStore -> AgentClient -> IO result)
  -> IO (Either MigrationError (Either AgentErrorType result))
withOfficialAgentRuntime identityLock dbOpts migrationConfig agentConfig initialServers backgroundMode useRuntime =
  withMVar identityLock $ \\_ -> do
    storeResult <- createAgentStore dbOpts migrationConfig
    case storeResult of
      Left migrationError -> pure (Left migrationError)
      Right store ->
        bracket (pure store) closeDBStore $ \\openedStore -> do
          agentResult <- runExceptT $
            getSMPAgentClient agentConfig initialServers openedStore backgroundMode
          case agentResult of
            Left agentError -> pure (Right (Left agentError))
            Right client ->
              bracket (pure client) disconnectAgentClient $ \\startedClient ->
                Right . Right <$> useRuntime openedStore startedClient
