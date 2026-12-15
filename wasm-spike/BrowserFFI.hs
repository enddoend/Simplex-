{-# LANGUAGE ForeignFunctionInterface #-}

module BrowserFFI where

addForBrowser :: Int -> Int -> Int
addForBrowser left right = left + right

foreign export javascript "simplex_smoke_add" addForBrowser
  :: Int -> Int -> Int
