{-# LANGUAGE OverloadedStrings #-}

module Main (main) where

import Control.Concurrent (forkIO)
import Control.Concurrent.MVar (newEmptyMVar, putMVar, takeMVar)
import Control.Concurrent.STM (atomically, newTBQueueIO, newTVarIO, writeTBQueue, writeTVar)
import Control.Monad (unless)
import Data.ByteString.Char8 (pack)
import Data.List (nub)
import Simplex.Messaging.Agent.Protocol (AEvt (..), AEvent (..), ATransmission, SAEntity (..))
import SimplexAgentBridge.EventTag (AgentEventTag (..), agentEventTag, agentEventTagCode, agentEventTagSchemaVersion)
import SimplexAgentBridge.EventQueue
  ( readTransmissionQueueSTM,
    readTransmissionQueueUntilInactiveSTM,
    tryReadTransmissionQueueSTM,
  )

main :: IO ()
main = do
  queue <- newTBQueueIO 4
  let firstTransmission :: ATransmission
      firstTransmission = (pack "corr-1", pack "entity-1", AEvt SAEConn OK)
      secondTransmission :: ATransmission
      secondTransmission = (pack "corr-2", pack "entity-2", AEvt SAEConn DELD)

  empty <- atomically $ tryReadTransmissionQueueSTM queue
  assert "empty queue returns Nothing" (empty == Nothing)

  atomically $ do
    writeTBQueue queue firstTransmission
    writeTBQueue queue secondTransmission

  firstReceived <- atomically $ readTransmissionQueueSTM queue
  secondReceived <- atomically $ readTransmissionQueueSTM queue

  assert "first transmission is preserved" (firstReceived == firstTransmission)
  assert "second transmission remains FIFO" (secondReceived == secondTransmission)

  remaining <- atomically $ tryReadTransmissionQueueSTM queue
  assert "queue is drained" (remaining == Nothing)

  -- Shutdown does not discard data that was already queued.
  shutdownQueue <- newTBQueueIO 2
  inactive <- newTVarIO False
  atomically $ writeTBQueue shutdownQueue firstTransmission
  queuedDuringShutdown <- atomically $
    readTransmissionQueueUntilInactiveSTM inactive shutdownQueue
  assert "queued transmission wins over inactive flag" (queuedDuringShutdown == Just firstTransmission)
  drainedAfterShutdown <- atomically $
    readTransmissionQueueUntilInactiveSTM inactive shutdownQueue
  assert "inactive empty queue terminates cleanly" (drainedAfterShutdown == Nothing)

  -- An active queue waits for data; after closure, it returns Nothing.
  activeQueue <- newTBQueueIO 1
  active <- newTVarIO True
  result <- newEmptyMVar
  _ <- forkIO $ atomically (readTransmissionQueueUntilInactiveSTM active activeQueue) >>= putMVar result
  atomically $ writeTVar active False
  closed <- takeMVar result
  assert "active flag transition releases blocked reader" (closed == Nothing)

  assert "all 48 upstream constructors have dispatch tags" (fromEnum (maxBound :: AgentEventTag) + 1 == 48)
  assert "tag schema version is explicit" (agentEventTagSchemaVersion == 1)
  let eventCodes = map agentEventTagCode [minBound .. maxBound]
  assert "event tag codes are non-empty and unique" (all (not . null) eventCodes && length (nub eventCodes) == 48)
  assert "stable connection tag code" (agentEventTagCode EventOK == "OK")
  assert "stable file tag code" (agentEventTagCode EventRFPROG == "RFPROG")
  assert "connection event tag" (agentEventTag (AEvt SAEConn OK) == EventOK)
  assert "agent lifecycle event tag" (agentEventTag (AEvt SAENone SUSPENDED) == EventSUSPENDED)
  assert "receive-file event tag" (agentEventTag (AEvt SAERcvFile (RFPROG 1 2)) == EventRFPROG)
  assert "send-file event tag" (agentEventTag (AEvt SAESndFile (SFPROG 1 2)) == EventSFPROG)

  putStrLn "Official SimpleX Agent typed event queue adapter: PASS"

assert :: String -> Bool -> IO ()
assert label condition =
  unless condition $ fail ("Assertion failed: " <> label)
