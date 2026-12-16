{-# LANGUAGE NamedFieldPuns #-}

-- | A minimal typed adapter over the official SimpleX Agent event queue.
--
-- This module deliberately preserves upstream ATransmission values. It does
-- not serialize Haskell events, invent a JSON envelope, or bypass AgentClient.
module SimplexAgentBridge.EventQueue
  ( readAgentTransmission,
    readAgentTransmissionUntilClosed,
    readAgentTransmissionSTM,
    readTransmissionQueueSTM,
    readTransmissionQueueUntilInactiveSTM,
    tryReadTransmissionQueueSTM,
  )
where

import Control.Concurrent.STM (STM, TBQueue, TVar, atomically, check, orElse, readTBQueue, readTVar, tryReadTBQueue)
import Simplex.Messaging.Agent.Client (AgentClient (..))
import Simplex.Messaging.Agent.Protocol (ATransmission)

-- | Block until the official Agent client has queued its next transmission.
-- Use 'readAgentTransmissionUntilClosed' when the Agent may be closed while
-- this consumer is waiting.
readAgentTransmission :: AgentClient -> IO ATransmission
readAgentTransmission = atomically . readAgentTransmissionSTM

-- | Read pending transmissions in FIFO order, then return Nothing after the
-- official AgentClient active flag becomes False. A queued transmission takes
-- precedence over the closed signal so shutdown does not discard queued data.
readAgentTransmissionUntilClosed :: AgentClient -> IO (Maybe ATransmission)
readAgentTransmissionUntilClosed AgentClient {active, subQ} =
  atomically $ readTransmissionQueueUntilInactiveSTM active subQ

-- | STM variant for callers that need to compose the read with other state.
readAgentTransmissionSTM :: AgentClient -> STM ATransmission
readAgentTransmissionSTM AgentClient {subQ} = readTransmissionQueueSTM subQ

-- | Read one complete (correlation ID, entity ID, typed event) transmission.
readTransmissionQueueSTM :: TBQueue ATransmission -> STM ATransmission
readTransmissionQueueSTM = readTBQueue

-- | Read queued data first, or finish when the owning Agent is inactive.
-- When the queue is empty and the Agent is still active, this retries and is
-- awakened by either a queue write or the active flag changing to False.
readTransmissionQueueUntilInactiveSTM :: TVar Bool -> TBQueue ATransmission -> STM (Maybe ATransmission)
readTransmissionQueueUntilInactiveSTM active queue =
  (Just <$> readTBQueue queue)
    `orElse` (readTVar active >>= \isActive -> check (not isActive) >> pure Nothing)

-- | Non-blocking read for controlled shutdown/drain paths.
tryReadTransmissionQueueSTM :: TBQueue ATransmission -> STM (Maybe ATransmission)
tryReadTransmissionQueueSTM = tryReadTBQueue
