---
"bake-native": patch
"@bake-native/codegen": patch
"@bake-native/compiler": patch
"@bake-native/core": patch
"@bake-native/react": patch
---

A build no longer asks for the permissions of native methods that the app may never call. An app that only picks photos with `ActivityResult` stopped with "permission camera is required", because `StatusBar` and `Linking` called their native modules by a computed name, and the build counted that as a call to every method of every module. `permissions: { camera: false }` did not help.

Now only a call that names its method stops the build, or a call that names a module which needs the permission for every method, such as `native.Location[name]()`. For a call with a computed module or method name, `permissions: { camera: false }` settles it. Without an answer, Android builds warn and say where the call is, and iOS builds ask for the text as for every installed module. The manifest lists such permissions in `unclearPermissions`, and `bake release check` warns when the installed app does not have them.

Such a call also no longer stops the build with "the bundle calls X" for an installed module that has no code for the target.

**The build now checks permissions for each target on its own.** A permission that one target declares also counted for the other, even when the other one sets it to `false`. So `{ target: 'android', permissions: { camera: false } }` beside a shared `camera` built an Android app that calls the camera without its permission. Such a call now stops the build. A package states only the permissions of its own target in `provides.permissions`, so `bake release check` refuses an update that needs another one. Version 0.13.0 has this fault for direct calls. iOS wants no text for `notifications`, so an iOS build no longer asks for that entry; `false` still refuses them.

A call to a method whose permission is set to `false` still stops the build, and the message now names the call. `bake package` no longer refuses a module that the code checks for first, for example with `hasNative('StatusBar')`.

The build now names `StatusBar` in `optionalNativeModules` of the manifest when the app uses it, so the update fingerprint of such an app changes once.

A view in `native/<name>`, such as `CameraView` from `bake add camera-view`, now needs its permission when the app shows it. Without one, or with `false`, both the iOS and the Android build stop and name the place. The manifest lists it in `requires.permissions`, so `bake release check` refuses an update that shows the scanner in an installed app without the camera.
