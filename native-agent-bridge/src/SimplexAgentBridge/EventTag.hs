{-# LANGUAGE GADTs #-}
{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}

-- | Stable constructor tags for dispatching official SimpleX Agent events.
--
-- This is intentionally a tag-only projection. It does not serialize event
-- payloads, IDs, connection material, message bodies, or cryptographic state.
module SimplexAgentBridge.EventTag
  ( AgentEventTag (..),
    agentEventTag,
    agentEventTagSchemaVersion,
    agentEventTagCode,
  )
where

import Data.Text (Text)
import Simplex.Messaging.Agent.Protocol (AEvt (..), AEvent (..), SAEntity (..))

-- | One constructor per upstream AEvent constructor at the pinned API
-- revision. The browser bridge must version this mapping independently from
-- the SMP Agent wire protocol and must never treat a tag as event payload.
data AgentEventTag
  = EventINV | EventLINK | EventLDATA | EventCONF | EventREQ | EventSREQ
  | EventSSENT | EventRJCT | EventINFO | EventCON | EventEND | EventDELD
  | EventCONNECT | EventDISCONNECT | EventDOWN | EventUP | EventSERVICE_ALL
  | EventSERVICE_DOWN | EventSERVICE_UP | EventSERVICE_END | EventSWITCH
  | EventRSYNC | EventSENT | EventMWARN | EventMERR | EventMERRS | EventMSG
  | EventMSGNTF | EventRCVD | EventMSGERR | EventQCONT | EventDEL_RCVQS
  | EventDEL_CONNS | EventDEL_USER | EventSTAT | EventOK | EventJOINED
  | EventERR | EventERRS | EventSUSPENDED | EventRFPROG | EventRFDONE
  | EventRFERR | EventRFWARN | EventSFPROG | EventSFDONE | EventSFERR
  | EventSFWARN
  deriving (Eq, Ord, Show, Enum, Bounded)

-- | Classify the constructor while retaining the original AEvt unchanged for
-- any trusted native consumer that needs its typed payload.
agentEventTag :: AEvt -> AgentEventTag
agentEventTag (AEvt SAEConn (INV _)) = EventINV
agentEventTag (AEvt SAEConn (LINK _ _)) = EventLINK
agentEventTag (AEvt SAEConn (LDATA _ _ _)) = EventLDATA
agentEventTag (AEvt SAEConn (CONF _ _ _ _)) = EventCONF
agentEventTag (AEvt SAEConn (REQ _ _ _ _ _ _)) = EventREQ
agentEventTag (AEvt SAEConn (SREQ _ _ _)) = EventSREQ
agentEventTag (AEvt SAEConn (SSENT _ _)) = EventSSENT
agentEventTag (AEvt SAEConn (RJCT _)) = EventRJCT
agentEventTag (AEvt SAEConn (INFO _ _)) = EventINFO
agentEventTag (AEvt SAEConn (CON _)) = EventCON
agentEventTag (AEvt SAEConn END) = EventEND
agentEventTag (AEvt SAEConn DELD) = EventDELD
agentEventTag (AEvt SAENone (CONNECT _ _)) = EventCONNECT
agentEventTag (AEvt SAENone (DISCONNECT _ _)) = EventDISCONNECT
agentEventTag (AEvt SAENone (DOWN _ _)) = EventDOWN
agentEventTag (AEvt SAENone (UP _ _)) = EventUP
agentEventTag (AEvt SAENone (SERVICE_ALL _)) = EventSERVICE_ALL
agentEventTag (AEvt SAENone (SERVICE_DOWN _ _)) = EventSERVICE_DOWN
agentEventTag (AEvt SAENone (SERVICE_UP _ _)) = EventSERVICE_UP
agentEventTag (AEvt SAENone (SERVICE_END _ _)) = EventSERVICE_END
agentEventTag (AEvt SAEConn (SWITCH _ _ _)) = EventSWITCH
agentEventTag (AEvt SAEConn (RSYNC _ _ _)) = EventRSYNC
agentEventTag (AEvt SAEConn (SENT _ _)) = EventSENT
agentEventTag (AEvt SAEConn (MWARN _ _)) = EventMWARN
agentEventTag (AEvt SAEConn (MERR _ _)) = EventMERR
agentEventTag (AEvt SAEConn (MERRS _ _)) = EventMERRS
agentEventTag (AEvt SAEConn (MSG _ _ _)) = EventMSG
agentEventTag (AEvt SAEConn (MSGNTF _ _)) = EventMSGNTF
agentEventTag (AEvt SAEConn (RCVD _ _)) = EventRCVD
agentEventTag (AEvt SAEConn (MSGERR _)) = EventMSGERR
agentEventTag (AEvt SAEConn QCONT) = EventQCONT
agentEventTag (AEvt SAEConn (DEL_RCVQS _)) = EventDEL_RCVQS
agentEventTag (AEvt SAEConn (DEL_CONNS _)) = EventDEL_CONNS
agentEventTag (AEvt SAENone (DEL_USER _)) = EventDEL_USER
agentEventTag (AEvt SAEConn (STAT _)) = EventSTAT
agentEventTag (AEvt SAEConn OK) = EventOK
agentEventTag (AEvt SAEConn (JOINED _)) = EventJOINED
agentEventTag (AEvt SAEConn (ERR _)) = EventERR
agentEventTag (AEvt SAENone (ERRS _)) = EventERRS
agentEventTag (AEvt SAENone SUSPENDED) = EventSUSPENDED
agentEventTag (AEvt SAERcvFile (RFPROG _ _)) = EventRFPROG
agentEventTag (AEvt SAERcvFile (RFDONE _)) = EventRFDONE
agentEventTag (AEvt SAERcvFile (RFERR _)) = EventRFERR
agentEventTag (AEvt SAERcvFile (RFWARN _)) = EventRFWARN
agentEventTag (AEvt SAESndFile (SFPROG _ _)) = EventSFPROG
agentEventTag (AEvt SAESndFile (SFDONE _ _ _)) = EventSFDONE
agentEventTag (AEvt SAESndFile (SFERR _)) = EventSFERR
agentEventTag (AEvt SAESndFile (SFWARN _)) = EventSFWARN

-- | Version of the explicit tag-code mapping. This is not the SMP Agent wire
-- protocol version and must be negotiated/checked independently.
agentEventTagSchemaVersion :: Int
agentEventTagSchemaVersion = 1

-- | Stable, payload-free textual codes for a separately versioned bridge DTO.
agentEventTagCode :: AgentEventTag -> Text
agentEventTagCode = \case
  EventINV -> "INV"
  EventLINK -> "LINK"
  EventLDATA -> "LDATA"
  EventCONF -> "CONF"
  EventREQ -> "REQ"
  EventSREQ -> "SREQ"
  EventSSENT -> "SSENT"
  EventRJCT -> "RJCT"
  EventINFO -> "INFO"
  EventCON -> "CON"
  EventEND -> "END"
  EventDELD -> "DELD"
  EventCONNECT -> "CONNECT"
  EventDISCONNECT -> "DISCONNECT"
  EventDOWN -> "DOWN"
  EventUP -> "UP"
  EventSERVICE_ALL -> "SERVICE_ALL"
  EventSERVICE_DOWN -> "SERVICE_DOWN"
  EventSERVICE_UP -> "SERVICE_UP"
  EventSERVICE_END -> "SERVICE_END"
  EventSWITCH -> "SWITCH"
  EventRSYNC -> "RSYNC"
  EventSENT -> "SENT"
  EventMWARN -> "MWARN"
  EventMERR -> "MERR"
  EventMERRS -> "MERRS"
  EventMSG -> "MSG"
  EventMSGNTF -> "MSGNTF"
  EventRCVD -> "RCVD"
  EventMSGERR -> "MSGERR"
  EventQCONT -> "QCONT"
  EventDEL_RCVQS -> "DEL_RCVQS"
  EventDEL_CONNS -> "DEL_CONNS"
  EventDEL_USER -> "DEL_USER"
  EventSTAT -> "STAT"
  EventOK -> "OK"
  EventJOINED -> "JOINED"
  EventERR -> "ERR"
  EventERRS -> "ERRS"
  EventSUSPENDED -> "SUSPENDED"
  EventRFPROG -> "RFPROG"
  EventRFDONE -> "RFDONE"
  EventRFERR -> "RFERR"
  EventRFWARN -> "RFWARN"
  EventSFPROG -> "SFPROG"
  EventSFDONE -> "SFDONE"
  EventSFERR -> "SFERR"
  EventSFWARN -> "SFWARN"
