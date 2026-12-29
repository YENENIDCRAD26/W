import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const templateDir = path.join(rootDir, 'android-template');
const mainDir = path.join(androidDir, 'app', 'src', 'main');

if (!fs.existsSync(androidDir)) {
  console.error('Error: android/ directory not found. Run "npx cap add android" first.');
  process.exit(1);
}

function copyTemplate(srcRelative, destPath) {
  const srcPath = path.join(templateDir, srcRelative);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing template file: ${srcPath}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
  console.log(`Copied ${srcRelative} -> ${path.relative(rootDir, destPath)}`);
}

// 1. Copy Android manifest, security config, colors, styles, and MainActivity
copyTemplate('AndroidManifest.xml', path.join(mainDir, 'AndroidManifest.xml'));
copyTemplate(
  'network_security_config.xml',
  path.join(mainDir, 'res', 'xml', 'network_security_config.xml')
);
copyTemplate('colors.xml', path.join(mainDir, 'res', 'values', 'colors.xml'));
copyTemplate('styles.xml', path.join(mainDir, 'res', 'values', 'styles.xml'));
copyTemplate(
  'MainActivity.java',
  path.join(mainDir, 'java', 'com', 'alaghalab', 'browser', 'MainActivity.java')
);

// Update Capacitor's ic_launcher_background.xml (avoids duplicate resource error with colors.xml)
const launcherBgXmlPath = path.join(mainDir, 'res', 'values', 'ic_launcher_background.xml');
fs.mkdirSync(path.dirname(launcherBgXmlPath), { recursive: true });
fs.writeFileSync(
  launcherBgXmlPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#090d16</color>
</resources>
`,
  'utf8'
);
console.log('Updated android/app/src/main/res/values/ic_launcher_background.xml');

// 2. Ensure res/xml/file_paths.xml exists for FileProvider
const filePathsXml = path.join(mainDir, 'res', 'xml', 'file_paths.xml');
if (!fs.existsSync(filePathsXml)) {
  fs.mkdirSync(path.dirname(filePathsXml), { recursive: true });
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
</paths>
`,
    'utf8'
  );
  console.log('Created android/app/src/main/res/xml/file_paths.xml');
}

// 3. Copy real app icons into Android mipmap directories
const icon512 = path.join(rootDir, 'public', 'pwa-512x512.png');
const icon192 = path.join(rootDir, 'public', 'pwa-192x192.png');
const fallbackIcon = fs.existsSync(icon512) ? icon512 : icon192;

if (fs.existsSync(fallbackIcon)) {
  const mipmapTargets = [
    { dir: 'mipmap-mdpi', src: fs.existsSync(icon192) ? icon192 : fallbackIcon },
    { dir: 'mipmap-hdpi', src: fs.existsSync(icon192) ? icon192 : fallbackIcon },
    { dir: 'mipmap-xhdpi', src: fs.existsSync(icon192) ? icon192 : fallbackIcon },
    { dir: 'mipmap-xxhdpi', src: fallbackIcon },
    { dir: 'mipmap-xxxhdpi', src: fallbackIcon },
  ];

  for (const target of mipmapTargets) {
    const outDir = path.join(mainDir, 'res', target.dir);
    fs.mkdirSync(outDir, { recursive: true });
    for (const fileName of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      fs.copyFileSync(target.src, path.join(outDir, fileName));
    }
  }
  console.log('Copied app launcher icons into android mipmap directories.');
} else {
  console.warn('Warning: No PNG app icon found in public/ (kept default Capacitor icons).');
}

// 4. Update strings.xml with app display name if present
const stringsXmlPath = path.join(mainDir, 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsXmlPath)) {
  let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
  stringsXml = stringsXml
    .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">Alaghalab Browser</string>')
    .replace(
      /<string name="title_activity_main">[^<]*<\/string>/,
      '<string name="title_activity_main">Alaghalab Browser</string>'
    );
  fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
  console.log('Updated strings.xml with Alaghalab Browser display name.');
}

// 5. Enforce Android API 35 (Capacitor 7 target) in variables.gradle
const variablesGradlePath = path.join(androidDir, 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let variables = fs.readFileSync(variablesGradlePath, 'utf8');
  const setVar = (name, value) => {
    const regex = new RegExp(`(${name}\\s*=\\s*)\\d+`);
    if (regex.test(variables)) {
      variables = variables.replace(regex, `$1${value}`);
    }
  };
  setVar('minSdkVersion', 23);
  setVar('compileSdkVersion', 35);
  setVar('targetSdkVersion', 35);
  fs.writeFileSync(variablesGradlePath, variables, 'utf8');
  console.log('Updated variables.gradle (minSdk 23, compileSdk 35, targetSdk 35).');
}

// 6. Keep versionCode monotonically increasing in GitHub Actions
const runNumber = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '', 10);
const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');
if (Number.isInteger(runNumber) && runNumber > 0 && fs.existsSync(appBuildGradlePath)) {
  let buildGradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  buildGradle = buildGradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  buildGradle = buildGradle.replace(/versionName\s+"[^"]*"/, `versionName "1.0.${runNumber}"`);
  fs.writeFileSync(appBuildGradlePath, buildGradle, 'utf8');
  console.log(`Updated app/build.gradle versionCode=${runNumber}, versionName="1.0.${runNumber}".`);
}

// 7. Aggressive APK size optimization (keeps all permissions, WebView, Capacitor & native gateway intact)
const proguardPath = path.join(androidDir, 'app', 'proguard-rules.pro');
const proguardRules = `# Alaghalab Browser - R8 / ProGuard keep rules (minimal APK without breaking features)
-keep class com.alaghalab.browser.** { *; }
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
    @com.getcapacitor.PluginMethod <methods>;
}
-keepattributes *Annotation*,JavascriptInterface,Signature,InnerClasses,EnclosingMethod
-keep class org.apache.cordova.** { *; }
-dontwarn com.getcapacitor.**
-dontwarn org.apache.cordova.**
-dontwarn okhttp3.**
-dontwarn okio.**
-optimizationpasses 5
-allowaccessmodification
`;
fs.writeFileSync(proguardPath, proguardRules, 'utf8');
console.log('Wrote android/app/proguard-rules.pro');

if (fs.existsSync(appBuildGradlePath)) {
  let buildGradle = fs.readFileSync(appBuildGradlePath, 'utf8');

  // Enable resource shrinking, R8 code minification, and PNG crunching in release builds
  if (/buildTypes\s*\{[\s\S]*?release\s*\{/.test(buildGradle)) {
    buildGradle = buildGradle.replace(
      /(release\s*\{)([\s\S]*?)(\})/,
      (match, open, body, close) => {
        let updated = body;
        if (/minifyEnabled\s+false/.test(updated)) {
          updated = updated.replace(/minifyEnabled\s+false/, 'minifyEnabled true');
        } else if (!/minifyEnabled\s+true/.test(updated)) {
          updated = `\n            minifyEnabled true${updated}`;
        }
        if (!/shrinkResources\s+true/.test(updated)) {
          updated = `\n            shrinkResources true${updated}`;
        }
        if (!/crunchPngs\s+true/.test(updated)) {
          updated = `\n            crunchPngs true${updated}`;
        }
        if (!/proguard-android-optimize\.txt/.test(updated)) {
          updated = updated.replace(
            /proguard-android\.txt/g,
            'proguard-android-optimize.txt'
          );
        }
        return `${open}${updated}${close}`;
      }
    );
  }

  // Keep only Arabic & English AndroidX string resources (drops ~80 unused locales)
  if (!/resConfigs\s/.test(buildGradle) && /defaultConfig\s*\{/.test(buildGradle)) {
    buildGradle = buildGradle.replace(
      /(defaultConfig\s*\{)/,
      `$1\n        resConfigs "ar", "en"`
    );
  }

  // Compress native libraries (if any) and drop redundant metadata files
  if (!/packagingOptions\s*\{|packaging\s*\{/.test(buildGradle) && /android\s*\{/.test(buildGradle)) {
    buildGradle = buildGradle.replace(
      /(android\s*\{)/,
      `$1
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
        resources {
            excludes += [
                'META-INF/*.kotlin_module',
                'META-INF/DEPENDENCIES',
                'META-INF/LICENSE*',
                'META-INF/NOTICE*',
                'META-INF/ASL2.0',
                'META-INF/*.version',
                'kotlin/**',
                'DebugProbesKt.bin',
                '**/*.properties'
            ]
        }
    }`
    );
  }

  fs.writeFileSync(appBuildGradlePath, buildGradle, 'utf8');
  console.log('Enabled R8 minification, shrinkResources, crunchPngs, resConfigs(ar,en), and packaging excludes.');
}

// Remove any unused AI Studio screenshot assets accidentally copied into Android assets
for (const dir of [
  path.join(rootDir, 'dist', 'assets', 'aistudio'),
  path.join(mainDir, 'assets', 'public', 'assets', 'aistudio'),
]) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`Removed unused bundled assets: ${path.relative(rootDir, dir)}`);
  }
}

console.log('Android project configuration completed successfully.');
