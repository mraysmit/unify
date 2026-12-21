import { configureStore } from '@reduxjs/toolkit'
import { createApi, fakeBaseQuery } from '@reduxjs/toolkit/query/react'
import { discover, type Capabilities, type Scope } from '../../api/client'
import { configuration, RequestFailure, type Context, type Listing, type Page } from '../../api/configuration'
import { endSession } from '../../state/session'
import { useWorkspace } from '../../state/workspace'

type RequestError = { status: number, correlationId?: string }
async function metadata<T>(request: Promise<T>) {
  try {
    return { data: await request }
  } catch (error) {
    return { error: { status: error instanceof RequestFailure ? error.status : 0 } }
  }
}

export function createWorkbench(authorize: () => string) {
  const client = configuration(authorize, endSession)
  const api = createApi({
    baseQuery: fakeBaseQuery<RequestError>(),
    keepUnusedDataFor: 0,
    endpoints: build => ({
      contexts: build.query<Context[], void>({
        queryFn: (_, { signal }) => metadata(client.contexts(signal)),
      }),
      listing: build.query<Page, Listing>({
        queryFn: (request, { signal }) => metadata(client.listing(request, signal)),
      }),
      capabilities: build.query<Capabilities, Scope>({
        async queryFn(scope, { signal }) {
          try {
            return await discover(scope, authorize(), signal)
          } catch {
            return { error: { status: 0 } }
          }
        },
      }),
    }),
  })
  const store = configureStore({
    reducer: { [api.reducerPath]: api.reducer },
    middleware: getDefault => getDefault().concat(api.middleware),
    devTools: false,
  })
  function cancel() {
    for (const request of store.dispatch(api.util.getRunningQueriesThunk())) request.abort()
  }
  return { api, store, client, cancel, clear: () => {
    cancel()
    store.dispatch(api.util.resetApiState())
    useWorkspace.getState().reset()
  } }
}
export type Workbench = ReturnType<typeof createWorkbench>
