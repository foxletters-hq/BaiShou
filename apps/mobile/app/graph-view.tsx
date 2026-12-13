import React from 'react'
import { Redirect } from 'expo-router'

export default function GraphViewRoute() {
  return <Redirect href="/memory?tab=graph" />
}
