{-# LANGUAGE OverloadedStrings #-}

module Main (main) where

import Control.Concurrent (forkIO)
import Control.Concurrent.MVar (newEmptyMVar, newMVar, putMVar, takeMVar)
import Control.Concurrent.STM (atomically, newTBQueueIO, newTVarIO, writeTBQueue, writeTVar)
import Control.Exception (SomeException, try)
import Control.Monad (unless)
import System.Timeout (timeout)
import Data.ByteString.Char8 (pack)
import Data.IORef (IORef, modifyIORef', newIORef, readIORef)
import Simplex.Messaging.Agent.Protocol (AEvt (..), AEvent (..), ATransmission, SAEntity (SAEConn))
import SimplexAgentBridge.EventQueue
  ( readTransmissionQueueSTM,
    readTransmissionQueueUntilInactiveSTM,
    tryReadTransmissionQueueSTM,
  )
import SimplexAgentBridge.RuntimeLifecycle (withSerializedAgentRuntime)

main :: IO ()
main = do
  testEventQueue
  testRuntimeLifecycle
  testRuntimeSerialization
  putStrLn "Official SimpleX Agent queue and runtime lifecycle adapters: PASS"

testEventQueue :: IO ()
testEventQueue = do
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

  shutdownQueue <- newTBQueueIO 2
  inactive <- newTVarIO False
  atomically $ writeTBQueue shutdownQueue firstTransmission
  queuedDuringShutdown <- atomically $
    readTransmissionQueueUntilInactiveSTM inactive shutdownQueue
  assert "queued transmission wins over inactive flag" (queuedDuringShutdown == Just firstTransmission)
  drainedAfterShutdown <- atomically $
    readTransmissionQueueUntilInactiveSTM inactive shutdownQueue
  assert "inactive empty queue terminates cleanly" (drainedAfterShutdown == Nothing)

  activeQueue <- newTBQueueIO 1
  active <- newTVarIO True
  result <- newEmptyMVar
  _ <- forkIO $ atomically (readTransmissionQueueUntilInactiveSTM active activeQueue) >>= putMVar result
  atomically $ writeTVar active False
  closed <- takeMVar result
  assert "active flag transition releases blocked reader" (closed == Nothing)

testRuntimeLifecycle :: IO ()
testRuntimeLifecycle = do
  lock <- newMVar ()
  events <- newIORef ([] :: [String])
  result <- withSerializedAgentRuntime lock
    (record events "open-store" >> pure "store")
    (\_ -> record events "start-agent" >> pure "agent")
    (\_ -> record events "stop-agent")
    (\_ -> record events "close-store")
    (\_ _ -> record events "use-runtime" >> pure (42 :: Int))
  assert "runtime action result" (result == 42)
  order <- readIORef events
  assert "normal lifecycle uses reverse-order cleanup"
    (order == ["open-store", "start-agent", "use-runtime", "stop-agent", "close-store"])

  failedStart <- newIORef ([] :: [String])
  failed <- try $ withSerializedAgentRuntime lock
    (record failedStart "open-store" >> pure "store")
    (\_ -> record failedStart "start-agent" >> fail "simulated Agent startup failure")
    (\_ -> record failedStart "stop-agent")
    (\_ -> record failedStart "close-store")
    (\_ _ -> record failedStart "use-runtime" >> pure ())
  assert "Agent startup failure propagates" (isFailure (failed :: Either SomeException ()))
  failedOrder <- readIORef failedStart
  assert "store closes when Agent startup fails"
    (failedOrder == ["open-store", "start-agent", "close-store"])

  failedAction <- newIORef ([] :: [String])
  actionFailure <- try $ withSerializedAgentRuntime lock
    (record failedAction "open-store" >> pure "store")
    (\_ -> record failedAction "start-agent" >> pure "agent")
    (\_ -> record failedAction "stop-agent")
    (\_ -> record failedAction "close-store")
    (\_ _ -> record failedAction "use-runtime" >> fail "simulated request failure")
  assert "runtime action failure propagates" (isFailure (actionFailure :: Either SomeException ()))
  actionOrder <- readIORef failedAction
  assert "Agent and store close when runtime action fails"
    (actionOrder == ["open-store", "start-agent", "use-runtime", "stop-agent", "close-store"])

record :: IORef [String] -> String -> IO ()
record ref value = modifyIORef' ref (<> [value])

isFailure :: Either SomeException a -> Bool
isFailure (Left _) = True
isFailure (Right _) = False

assert :: String -> Bool -> IO ()
assert label condition =
  unless condition $ fail ("Assertion failed: " <> label)


testRuntimeSerialization :: IO ()
testRuntimeSerialization = do
  lock <- newMVar ()
  firstEntered <- newEmptyMVar
  releaseFirst <- newEmptyMVar
  secondStarted <- newEmptyMVar
  secondOpened <- newEmptyMVar
  firstDone <- newEmptyMVar
  secondDone <- newEmptyMVar

  let open label = do
        if label == "first" then pure () else putMVar secondOpened ()
        pure label
      start _ = pure ()
      stop _ = pure ()
      close _ = pure ()

  _ <- forkIO $ do
    _ <- withSerializedAgentRuntime lock (open "first") start stop close
      (\_ _ -> putMVar firstEntered () >> takeMVar releaseFirst)
    putMVar firstDone ()
  takeMVar firstEntered

  _ <- forkIO $ do
    putMVar secondStarted ()
    _ <- withSerializedAgentRuntime lock (open "second") start stop close
      (\_ _ -> pure ())
    putMVar secondDone ()
  takeMVar secondStarted

  earlyOpen <- timeout 100000 (takeMVar secondOpened)
  assert "second runtime for the same identity waits for the first lifecycle" (earlyOpen == Nothing)

  putMVar releaseFirst ()
  takeMVar firstDone
  openedAfterRelease <- timeout 1000000 (takeMVar secondOpened)
  assert "second runtime for the same identity opens after first lifecycle releases lock" (openedAfterRelease == Just ())
  takeMVar secondDone
