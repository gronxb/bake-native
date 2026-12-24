package com.bakenative;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/** In Java because Kotlin makes an empty array for each call without arguments, and cannot say that there is none. */
final class BakeReflect {
    private BakeReflect() {}

    static Object call(Method method, Object target) throws IllegalAccessException, InvocationTargetException {
        return method.invoke(target, (Object[]) null);
    }
}
