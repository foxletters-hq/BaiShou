import React from 'react'
import { Redirect } from 'expo-router'

export function GraphCanvasScreen() {
  return <Redirect href="/memory?tab=graph" />
}
