package com.twg.video.core.player

import java.lang.ref.WeakReference
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy

/**
 * A listener of type [T] that forwards to the listener [owner] holds, for as long as [owner] is alive.
 * It holds [owner] weakly, so [listenerOf] must not capture it.
 *
 * ExoPlayer keeps its listeners strongly and its playback thread keeps the ExoPlayer reachable, so a
 * listener that captures the [com.margelo.nitro.video.HybridVideoPlayer] would keep a player that
 * nobody released alive forever. A forwarded call is a no-op once the owner is gone.
 *
 * The weak reference is to the owner and not to its listener: the listener is read from the owner's field
 * on every call. With a reference to the listener the field would only be written, R8 would remove it,
 * and the listener would be collected while the player plays.
 */
internal inline fun <reified T : Any, O : Any> weakListener(owner: O, noinline listenerOf: (O) -> T): T =
  weakListener(T::class.java, owner, listenerOf)

@PublishedApi
internal fun <T : Any, O : Any> weakListener(type: Class<T>, owner: O, listenerOf: (O) -> T): T {
  val reference = WeakReference(owner)
  val proxy = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, args ->
    if (method.declaringClass == Any::class.java) {
      // ExoPlayer removes a listener by equals(): only the proxy itself is equal to it.
      when (method.name) {
        "equals" -> proxy === args?.get(0)
        "hashCode" -> System.identityHashCode(proxy)
        else -> "Weak${type.simpleName}@${Integer.toHexString(System.identityHashCode(proxy))}"
      }
    } else {
      reference.get()?.let { player ->
        try {
          method.invoke(listenerOf(player), *(args ?: emptyArray()))
        } catch (e: InvocationTargetException) {
          throw e.targetException
        }
      }
    }
  }
  return type.cast(proxy)!!
}
