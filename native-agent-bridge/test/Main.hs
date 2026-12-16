{-# LANGUAGE OverloadedStrings #-}

module Main (main) where

import Control.Concurrent.STM (atomically, newTBQueueIO, writeTBQueue)
import Control.Monad (unless)
import Data.ByteString.Char8 (pack)
import Simplex.Messaging.Agent.Protocol (AEvt (..), AEvent (..), ATransmission, SAEEntity (SAEConn))
import SimplexAgentBridge.EventQueue
  ( readTransmissionQueueSTM,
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

  putStrLn "Official SimpleX Agent typed event queue adapter: PASS"

assert :: String -> Bool -> IO ()
assert label condition =
  unless condition $ fail ("Assertion failed: " <> label)
