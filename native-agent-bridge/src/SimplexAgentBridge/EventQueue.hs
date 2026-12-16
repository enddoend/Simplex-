{-# LANGUAGE NamedFieldPuns #-}

-- | A minimal typed adapter over the official SimpleX Agent event queue.
--
-- This module deliberately preserves upstream ATransmission values. It does
-- not serialize Haskell events, invent a JSON envelope, or bypass AgentClient.
module SimplexAgentBridge.EventQueue
  ( readAgentTransmission,
    readAgentTransmissionSTM,
    readTransmissionQueueSTM,
    tryReadTransmissionQueueSTM,
  )
where

import Control.Concurrent.STM (STM, TBQueue, atomically, readTBQueue, tryReadTBQueue)
import Simplex.Messaging.Agent.Client (AgentClient (subQ))
import Simplex.Messaging.Agent.Protocol (ATransmission)

-- | Block until the official Agent client has queued its next transmission.
-- Reading from the bounded TBQueue naturally participates in upstream
-- backpressure; callers must not silently discard returned transmissions.
readAgentTransmission :: AgentClient -> IO ATransmission
readAgentTransmission = atomically . readAgentTransmissionSTM

-- | STM variant for callers that need to compose the read with other state.
readAgentTransmissionSTM :: AgentClient -> STM ATransmission
readAgentTransmissionSTM AgentClient {subQ} = readTransmissionQueueSTM subQ

-- | Read one complete (correlation ID, entity ID, typed event) transmission.
readTransmissionQueueSTM :: TBQueue ATransmission -> STM ATransmission
readTransmissionQueueSTM = readTBQueue

-- | Non-blocking read for controlled shutdown/drain paths.
tryReadTransmissionQueueSTM :: TBQueue ATransmission -> STM (Maybe ATransmission)
tryReadTransmissionQueueSTM = tryReadTBQueue
