package com.bakenative.examples.brownfield

import android.os.Bundle
import android.view.MenuItem
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * Developer settings for the Brownfield Signal Engine catalog.
 * Debug metrics bar and embedded view outlines default to OFF.
 */
class SettingsActivity : ComponentActivity() {
    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "Settings"
        actionBar?.setDisplayHomeAsUpEnabled(true)
        setContent {
            BrownfieldTheme {
                var appearance by remember { mutableIntStateOf(Settings.appearance) }
                var perfMonitor by remember { mutableStateOf(Settings.perfMonitor) }
                var outline by remember { mutableStateOf(Settings.outline) }
                val commit = remember { BrownfieldApp.buildCommit(this@SettingsActivity) }

                LazyColumn(contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
                    item(key = "appearance-header") { SectionHeader("Appearance") }
                    item(key = "appearance-control") {
                        val labels = listOf("Auto", "Light", "Dark")
                        SingleChoiceSegmentedButtonRow(
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 8.dp),
                        ) {
                            labels.forEachIndexed { i, label ->
                                SegmentedButton(
                                    selected = appearance == i,
                                    onClick = {
                                        appearance = i
                                        Settings.appearance = i
                                        Settings.applyAppearance(this@SettingsActivity)
                                    },
                                    shape = SegmentedButtonDefaults.itemShape(i, labels.size),
                                ) { Text(label) }
                            }
                        }
                    }

                    item(key = "dev-header") { SectionHeader("Signal Engine Developer") }
                    performanceSettings(this@SettingsActivity)
                    item(key = "perf-toggle") {
                        ListItem(
                            headlineContent = { Text("Debug metrics bar") },
                            supportingContent = { Text("Show commit and adoption strip on non-promo screens (default off)") },
                            trailingContent = {
                                Switch(
                                    checked = perfMonitor,
                                    onCheckedChange = {
                                        perfMonitor = it
                                        Settings.perfMonitor = it
                                    },
                                )
                            },
                        )
                        HorizontalDivider()
                    }
                    item(key = "outline-toggle") {
                        ListItem(
                            headlineContent = { Text("Outline embedded views") },
                            supportingContent = { Text("Draw a dashed border around embedded Signal Engine sections") },
                            trailingContent = {
                                Switch(
                                    checked = outline,
                                    onCheckedChange = {
                                        outline = it
                                        Settings.outline = it
                                    },
                                )
                            },
                        )
                        HorizontalDivider()
                    }

                    item(key = "window-header") { SectionHeader("Window that ends at the system bars") }
                    listOf("react/keyboard", "react/offset-card").forEach { ref ->
                        val example = BrownfieldApp.find(this@SettingsActivity, ref) ?: return@forEach
                        item(key = "window-$ref") {
                            ListItem(
                                headlineContent = { Text(example.title) },
                                supportingContent = { Text("The window becomes smaller when the keyboard opens (adjustResize)") },
                                modifier = Modifier.clickable {
                                    startActivity(FittedWindowActivity.intent(this@SettingsActivity, example))
                                },
                            )
                            HorizontalDivider()
                        }
                    }

                    item(key = "about-header") { SectionHeader("About") }
                    item(key = "engine-info") {
                        ListItem(
                            headlineContent = { Text("Engine") },
                            supportingContent = { Text("Signal Engine (bake-core + Hermes)") },
                        )
                        HorizontalDivider()
                    }
                    item(key = "commit-info") {
                        ListItem(
                            headlineContent = { Text("Bundle build") },
                            supportingContent = { Text(commit) },
                        )
                        HorizontalDivider()
                    }
                    item(key = "reset") {
                        ListItem(
                            headlineContent = { Text("Reset developer settings") },
                            modifier = Modifier.clickable {
                                Settings.reset(this@SettingsActivity)
                                resetDeveloperTools()
                                appearance = Settings.appearance
                                perfMonitor = Settings.perfMonitor
                                outline = Settings.outline
                                Toast.makeText(this@SettingsActivity, "Settings reset", Toast.LENGTH_SHORT).show()
                            },
                        )
                    }
                }
            }
        }
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }
}
