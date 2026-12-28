package dev.pillion.app.ui

import android.app.LocaleManager
import android.content.Context
import android.os.Build
import android.os.LocaleList
import androidx.annotation.RequiresApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.pillion.app.R

/** Each language under its own name, so that it can be found in an app set to a foreign one. Tags as in `xml/locales`. */
private val Languages = listOf(
    "en" to "🇬🇧 English",
    "pl" to "🇵🇱 Polski",
    "de" to "🇩🇪 Deutsch",
    "fr" to "🇫🇷 Français",
    "es" to "🇪🇸 Español",
    "pt" to "🇵🇹 Português",
    "it" to "🇮🇹 Italiano",
    "zh-Hans" to "🇨🇳 简体中文",
    "ja" to "🇯🇵 日本語",
    "ko" to "🇰🇷 한국어",
)

/** Until the owner chooses, the app follows the phone. Android 12 cannot give one app its own language. */
val canChooseLanguage = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
@Composable
fun LanguagePicker() {
    val context = LocalContext.current
    val palette = LocalPalette.current
    val current = stringResource(R.string.language_tag)
    FlowRow(
        Modifier.selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for ((tag, name) in Languages) {
            val selected = tag == current
            Box(
                Modifier
                    .heightIn(min = 52.dp)
                    .clip(FieldShape)
                    .background(if (selected) Accent.lime else palette.paper)
                    .selectable(selected, role = Role.RadioButton) { choose(context, tag) }
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center,
            ) { Text(name, color = if (selected) Accent.ink else palette.ink) }
        }
    }
}

/** Android remembers the choice, applies it to the service too, and shows it in its own settings. */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
private fun choose(context: Context, tag: String) {
    context.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags(tag)
}
