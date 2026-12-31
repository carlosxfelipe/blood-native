-dontobfuscate
-keepclasseswithmembernames class dev.bloodnative.tour.** { native <methods>; }
-keepclassmembers class dev.bloodnative.tour.BloodLayout {
    private static float[] size(android.view.View,float,int,float,int);
}
